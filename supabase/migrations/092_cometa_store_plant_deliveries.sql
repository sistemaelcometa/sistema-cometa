-- Despachos desde silos a planta, con recepcion por camion.
begin;

alter table public.cometa_grain_events drop constraint if exists cometa_grain_events_check;
alter table public.cometa_grain_events add constraint cometa_grain_events_check check(
 (kind='deposit' and source_id is null and destination_id is not null)
 or (kind='direct_sale' and source_id is null and destination_id is null)
 or (kind='delivery' and destination_id is null)
 or (kind='sale' and source_id is not null and destination_id is null)
 or (kind='transfer' and source_id is not null and destination_id is not null and source_id<>destination_id)
);

create or replace function register_cometa_grain_batch(target_organization_id uuid,operation_id uuid,entry_date date,entry_kind text,sources jsonb,destination_store_id uuid default null,entry_detail text default '',entry_reference text default '')
returns uuid language plpgsql security definer set search_path=public as $$
declare payload jsonb; existing cometa_grain_events; part jsonb; origin uuid; source_store uuid; amount numeric; available numeric; latest date; crop_key text; truck_crop text;
begin
 if not has_org_role(target_organization_id,array['owner','admin','editor']::app_role[]) then raise exception 'No tenes permisos para registrar extracciones.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_organization_id::text,78));
 payload:=jsonb_build_object('batch_exit',true,'date',entry_date,'kind',entry_kind,'sources',sources,'destination',destination_store_id,'detail',entry_detail,'reference',entry_reference);
 select * into existing from cometa_grain_events e where e.operation_id=register_cometa_grain_batch.operation_id and e.receipt_for_event_id is null limit 1;
 if found then
  if existing.organization_id<>target_organization_id or existing.request is distinct from payload then raise exception 'La operacion ya existe con otros datos.'; end if;
  return operation_id;
 end if;
 if operation_id is null or exists(select 1 from cometa_harvests h where h.id=operation_id) or entry_date is null or entry_kind is null or entry_kind not in ('sale','transfer','delivery') then raise exception 'Revisa la fecha y el tipo de extraccion.'; end if;
 if jsonb_typeof(sources) is distinct from 'array' or jsonb_array_length(sources) not between 1 and 100 then raise exception 'Agrega al menos un origen de la mercaderia.'; end if;
 if entry_kind='delivery' then
  if not exists(select 1 from cometa_grain_stores s where s.id=destination_store_id and s.organization_id=target_organization_id and s.kind='plant' and s.deleted_at is null) then
   raise exception 'Elegi una planta de destino activa.';
  end if;
  if length(trim(coalesce(entry_reference,''))) not between 1 and 200 or length(trim(coalesce(entry_detail,'')))>200 then
   raise exception 'Identifica el camion con su patente, remito o referencia (hasta 200 caracteres).';
  end if;
 elsif entry_detail is null or length(trim(entry_detail)) not between 1 and 200 or length(coalesce(entry_reference,''))>200 then
  raise exception 'Completa el detalle de la extraccion (hasta 200 caracteres).';
 end if;
 if entry_kind='transfer' and not exists(select 1 from cometa_grain_stores s where s.id=destination_store_id and s.organization_id=target_organization_id) or entry_kind='sale' and destination_store_id is not null then raise exception 'Destino de traslado invalido.'; end if;
 for part in select value from jsonb_array_elements(sources) loop
  origin:=(part->>'harvest_id')::uuid;source_store:=(part->>'source_id')::uuid;amount:=(part->>'tonnes')::numeric;
  if amount is null or amount::text in ('NaN','Infinity','-Infinity') or amount<=0 or amount>=1e11 or amount<>round(amount,3) then raise exception 'Ingresa toneladas positivas con hasta 3 decimales en cada origen.'; end if;
  if not exists(select 1 from cometa_harvests h where h.id=origin and h.organization_id=target_organization_id) or not exists(select 1 from cometa_grain_stores s where s.id=source_store and s.organization_id=target_organization_id) or entry_kind='transfer' and source_store=destination_store_id then raise exception 'Origen o destino de mercaderia invalido.'; end if;
  if entry_kind='delivery' then
   if not exists(select 1 from cometa_grain_stores s where s.id=source_store and s.kind in ('silo','bag') and s.deleted_at is null) then
    raise exception 'Elegi un silo fijo o silo bolsa como origen de la entrega.';
   end if;
   select translate(lower(trim(h.crop)),'áéíóúü','aeiouu') into crop_key from cometa_harvests h where h.id=origin;
   if truck_crop is not null and truck_crop<>crop_key then raise exception 'Cada camion admite un solo cultivo.'; end if;
   truck_crop:=crop_key;
  end if;
  select max(event_date) into latest from cometa_grain_events e where e.harvest_id=origin and e.voided_at is null
   and (entry_kind<>'delivery' or e.source_id=source_store or e.destination_id=source_store);
  if latest is null or entry_date<latest then raise exception 'La fecha debe ser igual o posterior a la ultima operacion de cada partida (%).',latest; end if;
  select coalesce(sum(case when e.destination_id=source_store then e.tonnes else 0 end-case when e.source_id=source_store then e.tonnes else 0 end),0) into available from cometa_grain_events e where e.harvest_id=origin and e.voided_at is null;
  if amount>available then raise exception 'Una cantidad supera el saldo disponible de su origen: % toneladas.',available; end if;
  insert into cometa_grain_events(operation_id,organization_id,harvest_id,event_date,kind,source_id,destination_id,delivery_plant_id,tonnes,recipient,reference,request,created_by)
  values(operation_id,target_organization_id,origin,entry_date,entry_kind,source_store,
   case when entry_kind<>'delivery' then destination_store_id end,case when entry_kind='delivery' then destination_store_id end,
   amount,trim(coalesce(entry_detail,'')),trim(coalesce(entry_reference,'')),payload,auth.uid());
 end loop;
 return operation_id;
end $$;

create or replace function public.save_cometa_plant_receipt(
 target_organization_id uuid,target_event_id uuid,entry_received_on date,
 entry_unloaded_kg numeric,entry_shrinkage_kg numeric,expected_updated_at timestamptz
)
returns cometa_grain_unloadings language plpgsql security definer set search_path=public as $$
declare dispatch cometa_grain_events; receipt cometa_grain_events; previous cometa_grain_unloadings;
 saved cometa_grain_unloadings; available_kg numeric; allocation record; batch_delivery boolean;
begin
 if auth.uid() is null or not has_org_role(target_organization_id,array['owner','admin','editor']::app_role[]) then
  raise exception 'No tenes permisos para registrar recepciones.';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(target_organization_id::text,78));
 select * into dispatch from cometa_grain_events e where e.id=target_event_id and e.organization_id=target_organization_id and e.kind='delivery' and e.voided_at is null;
 if not found then raise exception 'La entrega no esta vigente o no pertenece a tu organizacion.'; end if;
 batch_delivery:=dispatch.request @> '{"batch_exit":true}'::jsonb;
 if batch_delivery then
  -- Toda la descarga se guarda una vez, en el primer origen del camion.
  select e.* into dispatch from cometa_grain_events e
   where e.organization_id=target_organization_id and e.operation_id=dispatch.operation_id and e.kind='delivery' and e.voided_at is null
   order by e.sequence limit 1;
 end if;
 if entry_received_on is null or entry_received_on<dispatch.event_date or entry_received_on>(now() at time zone 'America/Argentina/Buenos_Aires')::date then
  raise exception 'La fecha de recepcion debe estar entre la fecha de salida y hoy.';
 end if;
 if entry_unloaded_kg is null or entry_unloaded_kg<0 or entry_unloaded_kg>=1e14 or entry_unloaded_kg<>trunc(entry_unloaded_kg) then
  raise exception 'Ingresa kilos recibidos enteros, desde cero y sin decimales.';
 end if;
 if entry_shrinkage_kg is not null and (entry_shrinkage_kg<0 or entry_shrinkage_kg>entry_unloaded_kg or entry_shrinkage_kg<>trunc(entry_shrinkage_kg)) then
  raise exception 'La merma debe estar entre cero y los kilos recibidos, sin decimales.';
 end if;

 select * into previous from cometa_grain_unloadings u where u.event_id=dispatch.id;
 if previous.unloaded_kg=entry_unloaded_kg and previous.received_on=entry_received_on and previous.shrinkage_kg is not distinct from entry_shrinkage_kg then
  return previous;
 end if;
 if previous.updated_at is distinct from expected_updated_at then raise exception 'La recepcion cambio en otra pantalla. Cerra y volve a abrirla.'; end if;
 available_kg:=entry_unloaded_kg-entry_shrinkage_kg;

 -- Reparte los kilos netos entre las partidas en proporcion al peso cargado.
 -- La division entera y los mayores restos conservan el total exacto en kilos.
 for allocation in
  with parts as (
   select e.id,e.sequence,e.harvest_id,e.tonnes*1000 as loaded_kg,
    sum(e.tonnes*1000) over () as truck_kg
   from cometa_grain_events e
   where e.organization_id=target_organization_id and e.kind='delivery' and e.voided_at is null
    and (e.id=dispatch.id or (batch_delivery and e.operation_id=dispatch.operation_id))
  ), apportioned as (
   select *, div(available_kg*loaded_kg,truck_kg) as base_kg,
    mod(available_kg*loaded_kg,truck_kg) as remainder_kg
   from parts
  )
  select id,harvest_id,base_kg+case when row_number() over (order by remainder_kg desc,sequence)<=available_kg-sum(base_kg) over () then 1 else 0 end as credited_kg
  from apportioned order by sequence
 loop
  select * into receipt from cometa_grain_events e where e.receipt_for_event_id=allocation.id;
  if receipt.id is not null and receipt.voided_at is null
   and (receipt.tonnes*1000 is distinct from allocation.credited_kg or receipt.event_date<>entry_received_on)
   and exists (
    select 1 from cometa_grain_events e where e.organization_id=target_organization_id and e.harvest_id=allocation.harvest_id
     and e.source_id=dispatch.delivery_plant_id and e.voided_at is null and e.sequence>receipt.sequence
   ) then raise exception 'Anula las ventas posteriores de esa partida en la planta antes de corregir su saldo o fecha.'; end if;

  if allocation.credited_kg>0 then
   insert into cometa_grain_events(operation_id,organization_id,harvest_id,event_date,kind,destination_id,tonnes,receipt_for_event_id,created_by)
   values(dispatch.operation_id,target_organization_id,allocation.harvest_id,entry_received_on,'deposit',dispatch.delivery_plant_id,allocation.credited_kg/1000,allocation.id,auth.uid())
   on conflict(receipt_for_event_id) do update set tonnes=excluded.tonnes,event_date=excluded.event_date,voided_at=null;
  elsif receipt.id is not null and receipt.voided_at is null then
   update cometa_grain_events set voided_at=now() where id=receipt.id;
  end if;
 end loop;
 insert into cometa_grain_unloadings(event_id,organization_id,unloaded_kg,shrinkage_kg,received_on,updated_by)
 values(dispatch.id,target_organization_id,entry_unloaded_kg,entry_shrinkage_kg,entry_received_on,auth.uid())
 on conflict(event_id) do update set unloaded_kg=excluded.unloaded_kg,shrinkage_kg=excluded.shrinkage_kg,
  received_on=excluded.received_on,updated_by=excluded.updated_by,updated_at=clock_timestamp()
 returning * into saved;
 insert into audit_logs(organization_id,actor_user_id,action,entity_type,entity_id,operation_id,old_values,new_values)
 values(target_organization_id,auth.uid(),'cometa_plant_receipt_saved','cometa_grain_unloading',dispatch.id,dispatch.operation_id,
  case when previous.event_id is not null then to_jsonb(previous) end,to_jsonb(saved));
 return saved;
end $$;

commit;
