-- Exige patente al registrar camiones nuevos de venta directa desde cosecha.
begin;

create or replace function public.require_cometa_direct_sale_plate()
returns trigger language plpgsql set search_path=public as $$
begin
 if new.reference is null or new.reference !~ '[^[:space:]]' then
  raise exception 'Ingresa la patente de cada camion de venta directa.' using errcode='23514';
 end if;
 return new;
end $$;

drop trigger if exists cometa_direct_sale_plate_required on public.cometa_grain_events;
create trigger cometa_direct_sale_plate_required before insert on public.cometa_grain_events
 for each row when (new.kind='direct_sale') execute function public.require_cometa_direct_sale_plate();

revoke all on function public.require_cometa_direct_sale_plate() from public,anon,authenticated;

commit;
