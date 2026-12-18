-- Merma del pesaje en destino. Los registros anteriores quedan con merma pendiente.
begin;

alter table public.cometa_grain_unloadings
 add column if not exists shrinkage_kg numeric(14,0);

do $$ begin
 if not exists (
  select 1 from pg_constraint
  where conrelid='public.cometa_grain_unloadings'::regclass and conname='cometa_grain_unloadings_shrinkage_check'
 ) then
  alter table public.cometa_grain_unloadings add constraint cometa_grain_unloadings_shrinkage_check
   check(shrinkage_kg>=0 and shrinkage_kg<=unloaded_kg);
 end if;
end $$;

create or replace function public.save_cometa_grain_unloading(
 target_organization_id uuid,target_event_id uuid,entry_unloaded_kg numeric,expected_unloaded_kg numeric,
 entry_shrinkage_kg numeric,expected_shrinkage_kg numeric
)
returns cometa_grain_unloadings language plpgsql security definer set search_path=public as $$
declare selected cometa_grain_events; anchor_id uuid; previous cometa_grain_unloadings; saved cometa_grain_unloadings;
begin
 if auth.uid() is null or not has_org_role(target_organization_id,array['owner','admin','editor']::app_role[]) then
  raise exception 'No tenes permisos para registrar descargas.';
 end if;
 if entry_unloaded_kg is null or entry_unloaded_kg::text in ('NaN','Infinity','-Infinity') or entry_unloaded_kg<0 or entry_unloaded_kg>=1e14 or entry_unloaded_kg<>trunc(entry_unloaded_kg) then
  raise exception 'Ingresa kilogramos enteros, desde cero y sin decimales.';
 end if;
 if entry_shrinkage_kg is not null and (entry_shrinkage_kg<0 or entry_shrinkage_kg>entry_unloaded_kg or entry_shrinkage_kg<>trunc(entry_shrinkage_kg)) then
  raise exception 'La merma debe ser un numero entero de kilos entre cero y la descarga.';
 end if;

 -- Coordinar con extracciones y anulaciones bajo el mismo bloqueo.
 perform pg_advisory_xact_lock(hashtextextended(target_organization_id::text,78));
 select * into selected from cometa_grain_events e where e.id=target_event_id and e.organization_id=target_organization_id;
 if not found or selected.kind not in ('sale','direct_sale') or selected.voided_at is not null or coalesce(selected.request->>'stock_clear','false')='true' then
  raise exception 'La descarga solo se registra en salidas de mercaderia vigentes o ventas directas.';
 end if;
 anchor_id:=selected.id;
 if coalesce(selected.request->>'batch_exit','false')='true' then
  if exists(
   select 1 from cometa_grain_events e where e.organization_id=target_organization_id and e.operation_id=selected.operation_id
   and (e.kind<>'sale' or e.voided_at is not null or coalesce(e.request->>'stock_clear','false')='true')
  ) then
   raise exception 'La salida del camion ya no esta vigente. Actualiza el historial.';
  end if;
  select e.id into anchor_id from cometa_grain_events e where e.organization_id=target_organization_id and e.operation_id=selected.operation_id order by e.sequence limit 1;
 end if;

 select * into previous from cometa_grain_unloadings u where u.event_id=anchor_id;
 if previous.unloaded_kg=entry_unloaded_kg and previous.shrinkage_kg is not distinct from entry_shrinkage_kg then
  return previous;
 end if;
 if previous.unloaded_kg is distinct from expected_unloaded_kg or previous.shrinkage_kg is distinct from expected_shrinkage_kg then
  raise exception 'La descarga cambio en otra pantalla. Cerra y volve a abrir el registro antes de modificarla.';
 end if;
 insert into cometa_grain_unloadings(event_id,organization_id,unloaded_kg,shrinkage_kg,updated_by)
 values(anchor_id,target_organization_id,entry_unloaded_kg,entry_shrinkage_kg,auth.uid())
 on conflict(event_id) do update set
  unloaded_kg=excluded.unloaded_kg,shrinkage_kg=excluded.shrinkage_kg,updated_at=now(),updated_by=excluded.updated_by
 returning * into saved;
 insert into audit_logs(organization_id,actor_user_id,action,entity_type,entity_id,operation_id,old_values,new_values)
 values(target_organization_id,auth.uid(),'cometa_grain_unloading_saved','cometa_grain_unloading',anchor_id,selected.operation_id,
  case when previous.event_id is not null then to_jsonb(previous) else null end,to_jsonb(saved));
 return saved;
end $$;

-- Los clientes anteriores pueden guardar descargas con merma pendiente.
-- La comprobacion de concurrencia protege una merma registrada desde la version nueva.
create or replace function public.save_cometa_grain_unloading(
 target_organization_id uuid,target_event_id uuid,entry_unloaded_kg numeric,expected_unloaded_kg numeric default null
)
returns cometa_grain_unloadings language sql security definer set search_path=public as $$
 select public.save_cometa_grain_unloading(target_organization_id,target_event_id,entry_unloaded_kg,expected_unloaded_kg,null,null);
$$;
revoke all on function public.save_cometa_grain_unloading(uuid,uuid,numeric,numeric,numeric,numeric),public.save_cometa_grain_unloading(uuid,uuid,numeric,numeric) from public,anon;
grant execute on function public.save_cometa_grain_unloading(uuid,uuid,numeric,numeric,numeric,numeric),public.save_cometa_grain_unloading(uuid,uuid,numeric,numeric) to authenticated;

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
  'events',coalesce((select jsonb_agg(to_jsonb(e)||jsonb_build_object('unloaded_kg',u.unloaded_kg,'shrinkage_kg',u.shrinkage_kg) order by e.event_date desc,e.sequence desc) from keyed_events e left join cometa_grain_unloadings u on u.event_id=e.unloading_event_id and u.organization_id=target_organization_id),'[]'::jsonb)
 ) into result;
 return result;
end $$;
revoke all on function public.get_cometa_grain(uuid) from public,anon;
grant execute on function public.get_cometa_grain(uuid) to authenticated;

commit;
