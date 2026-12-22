-- Register a list of trucks together; each keeps its own history operation.
begin;

create or replace function public.register_cometa_grain_trucks(
 target_organization_id uuid,entry_date date,entry_kind text,
 destination_store_id uuid,entry_detail text,trucks jsonb
)
returns uuid[] language plpgsql security invoker set search_path=public as $$
declare truck jsonb; truck_id uuid; saved uuid[]:='{}';
begin
 if entry_kind is null or entry_kind not in ('sale','delivery') then
  raise exception 'Los camiones solo se usan para ventas y entregas.';
 end if;
 if jsonb_typeof(trucks) is distinct from 'array' then
  raise exception 'Agrega los camiones de la operacion.';
 end if;
 if jsonb_array_length(trucks) not between 1 and 100 then
  raise exception 'Agrega entre 1 y 100 camiones.';
 end if;

 -- The existing RPC checks permissions, available stock and retry identity.
 -- All calls share this transaction and its stock lock.
 for truck in select value from jsonb_array_elements(trucks) loop
  truck_id:=(truck->>'operation_id')::uuid;
  if truck_id is null or truck_id=any(saved) then
   raise exception 'Cada camion necesita un identificador distinto.';
  end if;
  saved:=array_append(saved,public.register_cometa_grain_batch(
   target_organization_id,truck_id,entry_date,entry_kind,truck->'sources',
   destination_store_id,entry_detail,coalesce(truck->>'reference','')
  ));
 end loop;
 return saved;
end $$;

revoke all on function public.register_cometa_grain_trucks(uuid,date,text,uuid,text,jsonb) from public,anon;
grant execute on function public.register_cometa_grain_trucks(uuid,date,text,uuid,text,jsonb) to authenticated;

commit;
