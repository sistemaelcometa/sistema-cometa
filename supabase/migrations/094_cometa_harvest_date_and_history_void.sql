-- Fecha fija de cosecha y anulacion de destinos individuales.

begin;

create or replace function public.register_cometa_harvest(target_organization_id uuid,operation_id uuid,entry_date date,entry_field_id uuid,entry_campaign text,entry_crop text,entry_tonnes numeric,allocations jsonb)
returns uuid language plpgsql security definer set search_path=public as $$
declare payload jsonb; existing cometa_harvests; row_data jsonb; amount numeric; total numeric:=0; dest uuid; event_kind text; harvest_day date;
begin
 if not has_org_role(target_organization_id,array['owner','admin','editor']::app_role[]) then raise exception 'No tenes permisos para registrar cosechas.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_organization_id::text,78));
 payload:=jsonb_build_object('date',entry_date,'field',entry_field_id,'campaign',entry_campaign,'crop',entry_crop,'tonnes',entry_tonnes,'allocations',allocations);
 select * into existing from cometa_harvests where id=operation_id;
 if found then
  if existing.organization_id<>target_organization_id or existing.request<>payload then raise exception 'La operacion ya existe con otros datos.'; end if;
  return existing.id;
 end if;
 if exists(select 1 from cometa_grain_events e where e.operation_id=register_cometa_harvest.operation_id) then raise exception 'La operacion ya existe con otros datos.'; end if;
 if operation_id is null or entry_date is null or not exists(select 1 from cometa_fields f where f.id=entry_field_id and f.organization_id=target_organization_id) then raise exception 'Revisa la fecha y el lote de origen.'; end if;
 if entry_campaign is null or length(trim(entry_campaign)) not between 1 and 40 or entry_crop is null or length(trim(entry_crop)) not between 1 and 80 then raise exception 'Completa campana y cultivo.'; end if;
 if entry_tonnes is null or entry_tonnes::text in ('NaN','Infinity','-Infinity') or entry_tonnes<=0 or entry_tonnes<>round(entry_tonnes,3) or entry_tonnes>=1e11 then raise exception 'Ingresa toneladas positivas con hasta 3 decimales.'; end if;
 if jsonb_typeof(allocations) is distinct from 'array' or jsonb_array_length(allocations) not between 1 and 100 then raise exception 'Indica al menos un destino de la cosecha.'; end if;
 -- La primera carga vigente fija la fecha de las siguientes. Los datos
 -- enviados quedan en request para que un reintento conserve su identidad.
 select h.harvest_date into harvest_day from cometa_harvests h
 where h.organization_id=target_organization_id and h.field_id=entry_field_id and h.campaign=trim(entry_campaign)
  and translate(lower(trim(h.crop)),'áéíóúü','aeiouu')=translate(lower(trim(entry_crop)),'áéíóúü','aeiouu')
  and exists(select 1 from cometa_grain_events e where e.harvest_id=h.id and e.operation_id=h.id
    and e.receipt_for_event_id is null and e.voided_at is null)
 order by h.created_at,h.id limit 1;
 harvest_day:=coalesce(harvest_day,entry_date);
 insert into cometa_harvests(id,organization_id,field_id,harvest_date,campaign,crop,tonnes,request,created_by) values(operation_id,target_organization_id,entry_field_id,harvest_day,trim(entry_campaign),trim(entry_crop),entry_tonnes,payload,auth.uid());
 for row_data in select value from jsonb_array_elements(allocations) loop
  amount:=(row_data->>'tonnes')::numeric;dest:=nullif(row_data->>'store_id','')::uuid;event_kind:=row_data->>'kind';
  if amount is null or amount::text in ('NaN','Infinity','-Infinity') or amount<=0 or amount<>round(amount,3) or amount>=1e11 or event_kind is null or event_kind not in ('deposit','direct_sale','delivery') then raise exception 'Revisa las toneladas y el tipo de cada destino.'; end if;
  if event_kind='deposit' and not exists(select 1 from cometa_grain_stores s where s.id=dest and s.organization_id=target_organization_id) or event_kind='direct_sale' and dest is not null then raise exception 'Destino de cosecha invalido.'; end if;
  if event_kind='delivery' and (not exists(select 1 from cometa_grain_stores s where s.id=dest and s.organization_id=target_organization_id and s.kind='plant' and s.deleted_at is null) or length(trim(coalesce(row_data->>'reference','')))=0) then raise exception 'Elegi una planta activa e identifica el camion o remito.'; end if;
  if length(coalesce(row_data->>'recipient',''))>200 or length(coalesce(row_data->>'reference',''))>200 then raise exception 'Destino o referencia demasiado largo.'; end if;
  insert into cometa_grain_events(operation_id,organization_id,harvest_id,event_date,kind,destination_id,delivery_plant_id,tonnes,recipient,reference,created_by) values(operation_id,target_organization_id,operation_id,harvest_day,event_kind,case when event_kind='deposit' then dest end,case when event_kind='delivery' then dest end,amount,coalesce(row_data->>'recipient',''),coalesce(row_data->>'reference',''),auth.uid());
  total:=total+amount;
 end loop;
 if total<>entry_tonnes then raise exception 'El reparto de destinos debe coincidir con las toneladas cosechadas.'; end if;
 return operation_id;
end $$;

create or replace function public.void_cometa_harvest_history_movement(target_organization_id uuid,target_event_id uuid)
returns void language plpgsql security definer set search_path=public as $$
declare
 movement cometa_grain_events;
 receipt cometa_grain_events;
 stocked_at uuid;
 stocked_sequence bigint;
 remaining numeric;
begin
 if auth.uid() is null or not has_org_role(target_organization_id,array['owner','admin','editor']::app_role[]) then
  raise exception 'No tenes permisos para anular movimientos.';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(target_organization_id::text,78));
 select * into movement from cometa_grain_events e
 where e.organization_id=target_organization_id and e.id=target_event_id and e.receipt_for_event_id is null;
 if not found then raise exception 'No se encontro el movimiento.'; end if;
 if movement.voided_at is not null then return; end if;

 -- Las salidas posteriores se registran por camion u operacion.
 if movement.operation_id<>movement.harvest_id then
  perform void_cometa_grain_operation(target_organization_id,movement.operation_id);
  return;
 end if;
 if movement.source_id is not null or movement.kind not in ('deposit','direct_sale','delivery') then
  raise exception 'El movimiento no es un destino de cosecha.';
 end if;

 if movement.kind='deposit' then
  stocked_at:=movement.destination_id;
  stocked_sequence:=movement.sequence;
 elsif movement.kind='delivery' then
  select * into receipt from cometa_grain_events e
   where e.organization_id=target_organization_id and e.receipt_for_event_id=movement.id and e.voided_at is null;
  stocked_at:=receipt.destination_id;
  stocked_sequence:=receipt.sequence;
 end if;
 if exists(select 1 from cometa_grain_events e
   where e.organization_id=target_organization_id and e.harvest_id=movement.harvest_id
    and e.source_id=stocked_at and e.sequence>stocked_sequence and e.voided_at is null) then
  raise exception 'Primero anula las salidas posteriores de esta partida en ese almacenamiento.';
 end if;

 update cometa_grain_events e set voided_at=now()
 where e.organization_id=target_organization_id and e.voided_at is null
  and (e.id=movement.id or e.receipt_for_event_id=movement.id);
 select coalesce(sum(e.tonnes),0) into remaining from cometa_grain_events e
 where e.organization_id=target_organization_id and e.harvest_id=movement.harvest_id
  and e.operation_id=movement.operation_id and e.receipt_for_event_id is null and e.voided_at is null;
 if remaining>0 then
  update cometa_harvests h set tonnes=remaining where h.id=movement.harvest_id and h.organization_id=target_organization_id;
 end if;
 insert into audit_logs(organization_id,actor_user_id,action,entity_type,entity_id,operation_id,old_values,new_values)
 values(target_organization_id,auth.uid(),'cometa_harvest_destination_voided','cometa_grain_event',movement.id,movement.operation_id,
  to_jsonb(movement),jsonb_build_object('remaining_harvest_tonnes',remaining));
end $$;
revoke all on function public.void_cometa_harvest_history_movement(uuid,uuid) from public,anon;
grant execute on function public.void_cometa_harvest_history_movement(uuid,uuid) to authenticated;

commit;
