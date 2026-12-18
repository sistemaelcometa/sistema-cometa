-- Plantas, entregas desde cosecha y saldo recibido por camion.
begin;

alter table public.cometa_grain_stores drop constraint if exists cometa_grain_stores_kind_check;
alter table public.cometa_grain_stores add constraint cometa_grain_stores_kind_check check(kind in ('silo','bag','plant'));
alter table public.cometa_grain_stores drop constraint if exists cometa_store_bag_number_check;
alter table public.cometa_grain_stores add constraint cometa_store_bag_number_check check(
 (kind='bag' and bag_number is not null and bag_number>0) or (kind in ('silo','plant') and bag_number is null)
);
create unique index if not exists cometa_plant_name_key on public.cometa_grain_stores(organization_id,lower(trim(name))) where kind='plant';

alter table public.cometa_grain_events add column if not exists delivery_plant_id uuid references public.cometa_grain_stores(id);
alter table public.cometa_grain_events add column if not exists receipt_for_event_id uuid references public.cometa_grain_events(id) on delete cascade;
alter table public.cometa_grain_events drop constraint if exists cometa_grain_events_kind_check;
alter table public.cometa_grain_events add constraint cometa_grain_events_kind_check check(kind in ('deposit','direct_sale','sale','transfer','delivery'));
alter table public.cometa_grain_events drop constraint if exists cometa_grain_events_check;
alter table public.cometa_grain_events add constraint cometa_grain_events_check check(
 (kind='deposit' and source_id is null and destination_id is not null)
 or (kind in ('direct_sale','delivery') and source_id is null and destination_id is null)
 or (kind='sale' and source_id is not null and destination_id is null)
 or (kind='transfer' and source_id is not null and destination_id is not null and source_id<>destination_id)
);
alter table public.cometa_grain_events drop constraint if exists cometa_grain_delivery_check;
alter table public.cometa_grain_events add constraint cometa_grain_delivery_check check(
 (kind='delivery')=(delivery_plant_id is not null) and (receipt_for_event_id is null or kind='deposit')
);
create unique index if not exists cometa_grain_plant_receipt_key on public.cometa_grain_events(receipt_for_event_id);
alter table public.cometa_grain_unloadings add column if not exists received_on date;

create or replace function public.guard_cometa_plant_event()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.delivery_plant_id is not null and not exists (
  select 1 from cometa_grain_stores s where s.id=new.delivery_plant_id and s.organization_id=new.organization_id and s.kind='plant' and s.deleted_at is null
 ) then raise exception 'Elegi una planta activa de tu organizacion.'; end if;
 if new.receipt_for_event_id is not null and not exists (
  select 1 from cometa_grain_events e where e.id=new.receipt_for_event_id and e.kind='delivery'
   and e.organization_id=new.organization_id and e.operation_id=new.operation_id and e.harvest_id=new.harvest_id
   and e.delivery_plant_id=new.destination_id and e.voided_at is null and e.event_date<=new.event_date
 ) then raise exception 'La recepcion debe pertenecer a una entrega vigente de la planta.'; end if;
 if new.receipt_for_event_id is null and exists(select 1 from cometa_grain_stores s where s.id=new.destination_id and s.kind='plant') then
  raise exception 'Para acreditar mercaderia en una planta, registra la recepcion de una entrega.';
 end if;
 if (new.kind<>'sale' or new.request @> '{"stock_clear":true}'::jsonb)
  and exists(select 1 from cometa_grain_stores s where s.id=new.source_id and s.kind='plant') then
  raise exception 'La mercaderia disponible en una planta se retira registrando una venta.';
 end if;
 return new;
end $$;
drop trigger if exists cometa_plant_event_guard on public.cometa_grain_events;
create trigger cometa_plant_event_guard before insert or update of kind,source_id,destination_id,delivery_plant_id,receipt_for_event_id
 on public.cometa_grain_events for each row execute function public.guard_cometa_plant_event();
revoke all on function public.guard_cometa_plant_event() from public,anon,authenticated;

create or replace function public.save_cometa_plant_receipt(
 target_organization_id uuid,target_event_id uuid,entry_received_on date,
 entry_unloaded_kg numeric,entry_shrinkage_kg numeric,expected_updated_at timestamptz
)
returns cometa_grain_unloadings language plpgsql security definer set search_path=public as $$
declare dispatch cometa_grain_events; receipt cometa_grain_events; previous cometa_grain_unloadings;
 saved cometa_grain_unloadings; available_kg numeric;
begin
 if auth.uid() is null or not has_org_role(target_organization_id,array['owner','admin','editor']::app_role[]) then
  raise exception 'No tenes permisos para registrar recepciones.';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(target_organization_id::text,78));
 select * into dispatch from cometa_grain_events e where e.id=target_event_id and e.organization_id=target_organization_id and e.kind='delivery' and e.voided_at is null;
 if not found then raise exception 'La entrega no esta vigente o no pertenece a tu organizacion.'; end if;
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
 select * into receipt from cometa_grain_events e where e.receipt_for_event_id=dispatch.id;

 if receipt.id is not null and receipt.voided_at is null
  and (receipt.tonnes*1000 is distinct from available_kg or receipt.event_date<>entry_received_on)
  and exists (
   select 1 from cometa_grain_events e where e.organization_id=target_organization_id and e.harvest_id=dispatch.harvest_id
    and e.source_id=dispatch.delivery_plant_id and e.voided_at is null and e.sequence>receipt.sequence
  ) then raise exception 'Anula las ventas posteriores de esa partida en la planta antes de corregir su saldo o fecha.'; end if;

 if available_kg>0 then
  insert into cometa_grain_events(operation_id,organization_id,harvest_id,event_date,kind,destination_id,tonnes,receipt_for_event_id,created_by)
  values(dispatch.operation_id,target_organization_id,dispatch.harvest_id,entry_received_on,'deposit',dispatch.delivery_plant_id,available_kg/1000,dispatch.id,auth.uid())
  on conflict(receipt_for_event_id) do update set tonnes=excluded.tonnes,event_date=excluded.event_date,voided_at=null;
 elsif receipt.id is not null and receipt.voided_at is null then
  update cometa_grain_events set voided_at=now() where id=receipt.id;
 end if;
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
revoke all on function public.save_cometa_plant_receipt(uuid,uuid,date,numeric,numeric,timestamptz) from public,anon;
grant execute on function public.save_cometa_plant_receipt(uuid,uuid,date,numeric,numeric,timestamptz) to authenticated;

create or replace function save_cometa_grain_store(
 target_organization_id uuid,entry_kind text,entry_name text,entry_location text,
 entry_capacity numeric default null,target_id uuid default null,operation_id uuid default null
)
returns jsonb language plpgsql security definer set search_path=public as $$
declare saved cometa_grain_stores;
begin
 if not has_org_role(target_organization_id,array['owner','admin','editor']::app_role[]) then raise exception 'No tenes permisos para configurar almacenamientos.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_organization_id::text,78));
 if entry_kind is null or entry_kind not in ('silo','bag','plant') or entry_name is null or length(trim(entry_name)) not between 1 and 120 or entry_location is null or length(trim(entry_location)) not between 1 and 120 then raise exception 'Revisa el tipo, nombre y ubicacion del almacenamiento.'; end if;
 if entry_capacity is not null and (entry_capacity::text in ('NaN','Infinity','-Infinity') or entry_capacity<=0 or entry_capacity<>round(entry_capacity,3) or entry_capacity>=1e11) then raise exception 'Revisa la capacidad en toneladas.'; end if;
 if entry_kind in ('bag','plant') then entry_capacity:=null; end if;
 if target_id is null then
  if operation_id is null then raise exception 'Falta la identidad de creacion del almacenamiento.'; end if;
  select * into saved from cometa_grain_stores s where s.id=operation_id;
  if found then
   if saved.organization_id<>target_organization_id or saved.kind<>entry_kind or saved.name<>trim(entry_name) or saved.location<>trim(entry_location) or saved.capacity is distinct from entry_capacity then raise exception 'La operacion ya existe con otros datos.'; end if;
   return to_jsonb(saved);
  end if;
  insert into cometa_grain_stores(id,organization_id,name,location,kind,capacity)
  values(operation_id,target_organization_id,trim(entry_name),trim(entry_location),entry_kind,entry_capacity) returning * into saved;
 else
  update cometa_grain_stores set name=trim(entry_name),location=trim(entry_location),kind=entry_kind,capacity=entry_capacity
  where id=target_id and organization_id=target_organization_id returning * into saved;
  if not found then raise exception 'El almacenamiento no pertenece a esta organizacion.'; end if;
 end if;
 return to_jsonb(saved);
exception when unique_violation then
 if entry_kind='plant' then raise exception 'Ya existe una planta con ese nombre.'; end if;
 raise exception 'Ya existe un silo fijo con ese nombre en esta ubicacion.';
end $$;

create or replace function register_cometa_harvest(target_organization_id uuid,operation_id uuid,entry_date date,entry_field_id uuid,entry_campaign text,entry_crop text,entry_tonnes numeric,allocations jsonb)
returns uuid language plpgsql security definer set search_path=public as $$
declare payload jsonb; existing cometa_harvests; row_data jsonb; amount numeric; total numeric:=0; dest uuid; event_kind text;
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
 insert into cometa_harvests(id,organization_id,field_id,harvest_date,campaign,crop,tonnes,request,created_by) values(operation_id,target_organization_id,entry_field_id,entry_date,trim(entry_campaign),trim(entry_crop),entry_tonnes,payload,auth.uid());
 for row_data in select value from jsonb_array_elements(allocations) loop
  amount:=(row_data->>'tonnes')::numeric;dest:=nullif(row_data->>'store_id','')::uuid;event_kind:=row_data->>'kind';
  if amount is null or amount::text in ('NaN','Infinity','-Infinity') or amount<=0 or amount<>round(amount,3) or amount>=1e11 or event_kind is null or event_kind not in ('deposit','direct_sale','delivery') then raise exception 'Revisa las toneladas y el tipo de cada destino.'; end if;
  if event_kind='deposit' and not exists(select 1 from cometa_grain_stores s where s.id=dest and s.organization_id=target_organization_id) or event_kind='direct_sale' and dest is not null then raise exception 'Destino de cosecha invalido.'; end if;
  if event_kind='delivery' and (not exists(select 1 from cometa_grain_stores s where s.id=dest and s.organization_id=target_organization_id and s.kind='plant' and s.deleted_at is null) or length(trim(coalesce(row_data->>'reference','')))=0) then raise exception 'Elegi una planta activa e identifica el camion o remito.'; end if;
  if length(coalesce(row_data->>'recipient',''))>200 or length(coalesce(row_data->>'reference',''))>200 then raise exception 'Destino o referencia demasiado largo.'; end if;
  insert into cometa_grain_events(operation_id,organization_id,harvest_id,event_date,kind,destination_id,delivery_plant_id,tonnes,recipient,reference,created_by) values(operation_id,target_organization_id,operation_id,entry_date,event_kind,case when event_kind='deposit' then dest end,case when event_kind='delivery' then dest end,amount,coalesce(row_data->>'recipient',''),coalesce(row_data->>'reference',''),auth.uid());
  total:=total+amount;
 end loop;
 if total<>entry_tonnes then raise exception 'El reparto de destinos debe coincidir con las toneladas cosechadas.'; end if;
 return operation_id;
end $$;

create or replace function void_cometa_grain_operation(target_organization_id uuid,target_operation_id uuid)
returns void language plpgsql security definer set search_path=public as $$
begin
 if not has_org_role(target_organization_id,array['owner','admin','editor']::app_role[]) then raise exception 'No tenes permisos para anular operaciones.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_organization_id::text,78));
 if not exists(select 1 from cometa_grain_events where organization_id=target_organization_id and operation_id=target_operation_id) then raise exception 'No se encontro la operacion.'; end if;
 if not exists(select 1 from cometa_grain_events where organization_id=target_organization_id and operation_id=target_operation_id and voided_at is null) then return; end if;
 -- Las recepciones pertenecen al despacho original y pueden confirmarse fuera de orden.
 if exists(
  select 1 from (select harvest_id,min(sequence) as first_sequence from cometa_grain_events where organization_id=target_organization_id and operation_id=target_operation_id group by harvest_id) affected
  join cometa_grain_events later on later.harvest_id=affected.harvest_id
  where later.voided_at is null and later.receipt_for_event_id is null and later.operation_id<>target_operation_id and later.sequence>affected.first_sequence
 ) then raise exception 'Primero anula las operaciones posteriores de las partidas involucradas.'; end if;
 update cometa_grain_events set voided_at=coalesce(voided_at,now()) where organization_id=target_organization_id and operation_id=target_operation_id;
end $$;

create or replace function public.get_cometa_grain(target_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare result jsonb;
begin
 if not is_org_member(target_organization_id) then raise exception 'No tenes permisos para ver estas cosechas.'; end if;
 with events as (select * from cometa_grain_events where organization_id=target_organization_id),
 keyed_events as (
  select e.*,first_value(e.id) over(partition by case when e.request->>'batch_exit'='true' then 'batch:'||e.operation_id::text else 'event:'||e.id::text end order by e.sequence) as unloading_event_id from events e
 ),
 balances as (
  select harvest_id,store_id,sum(delta) as tonnes from (
   select harvest_id,destination_id as store_id,tonnes as delta from events where voided_at is null and destination_id is not null
   union all select harvest_id,source_id,-tonnes from events where voided_at is null and source_id is not null
  ) x group by harvest_id,store_id having sum(delta)>0
 ) select jsonb_build_object(
  'fields',coalesce((select jsonb_agg(to_jsonb(f) order by f.name) from cometa_fields f where f.organization_id=target_organization_id),'[]'::jsonb),
  'stores',coalesce((select jsonb_agg(to_jsonb(s)||jsonb_build_object('archived',cometa_bag_is_archived(s.id)) order by s.location,s.name,s.bag_number) from cometa_grain_stores s where s.organization_id=target_organization_id),'[]'::jsonb),
  'harvests',coalesce((select jsonb_agg(to_jsonb(h)||jsonb_build_object('field_name',f.name,'voided',not exists(select 1 from events e where e.harvest_id=h.id and e.voided_at is null)) order by h.harvest_date desc,h.created_at desc) from cometa_harvests h join cometa_fields f on f.id=h.field_id where h.organization_id=target_organization_id),'[]'::jsonb),
  'balances',coalesce((select jsonb_agg(to_jsonb(b)) from balances b),'[]'::jsonb),
  'events',coalesce((select jsonb_agg(to_jsonb(e)||jsonb_build_object('unloaded_kg',u.unloaded_kg,'shrinkage_kg',u.shrinkage_kg,'received_on',u.received_on,'unloading_updated_at',u.updated_at) order by e.event_date desc,e.sequence desc) from keyed_events e left join cometa_grain_unloadings u on u.event_id=e.unloading_event_id and u.organization_id=target_organization_id),'[]'::jsonb)
 ) into result;
 return result;
end $$;

commit;
