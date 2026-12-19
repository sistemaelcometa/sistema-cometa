-- Vinculo entre Caja y Contactos, con recuperacion conservadora del historial.
begin;

alter table public.cometa_movements add column if not exists contact_id uuid;
create unique index if not exists cometa_contacts_org_id_key on public.cometa_suppliers(organization_id,id);
do $$ begin
 if not exists(select 1 from pg_constraint where conrelid='public.cometa_movements'::regclass and conname='cometa_movements_contact_fkey') then
  alter table public.cometa_movements add constraint cometa_movements_contact_fkey
   foreign key (organization_id,contact_id) references public.cometa_suppliers(organization_id,id);
 end if;
end $$;
create index if not exists cometa_movements_contact_history_idx
 on public.cometa_movements(organization_id,contact_id,movement_date desc,created_at desc,id) where contact_id is not null;

-- Si se reutilizo el nombre de un contacto archivado, queda para vincular manualmente.
with unique_contacts as (
 select organization_id,lower(regexp_replace(trim(name),'\s+',' ','g')) as name_key,(array_agg(id))[1] as id
 from public.cometa_suppliers group by organization_id,lower(regexp_replace(trim(name),'\s+',' ','g')) having count(*)=1
)
update public.cometa_movements m set contact_id=c.id
from unique_contacts c
where m.contact_id is null and m.organization_id=c.organization_id
 and lower(regexp_replace(trim(m.counterparty),'\s+',' ','g'))=c.name_key;

create or replace function public.register_cometa_movement_with_contact(
  target_organization_id uuid, movement_kind text, entry_date date, entry_category_id uuid,
  entry_amount numeric, entry_currency text, entry_concept text,
  entry_counterparty text default null, entry_document_number text default null,
  entry_notes text default null, receipt_path text default null, receipt_name text default null,
  operation_id uuid default null, entry_contact_id uuid default null
)
returns cometa_movements language plpgsql security definer set search_path=public as $$
declare saved cometa_movements; signature text; movement_args jsonb; linked_contact_id uuid;
begin
  if auth.uid() is null or not has_org_role(target_organization_id,array['owner','admin','editor']::app_role[]) then
    raise exception 'No tenes permisos para registrar movimientos.';
  end if;
  if movement_kind not in ('income','expense') or movement_kind is null
    or entry_currency not in ('ARS','USD') or entry_currency is null
    or entry_date is null or operation_id is null then raise exception 'Datos del movimiento incompletos.'; end if;
  if entry_amount is null or entry_amount<=0 or entry_amount>=1000000000000 or entry_amount<>round(entry_amount,2)
    or entry_amount::text in ('NaN','Infinity','-Infinity') then raise exception 'El importe debe ser positivo y tener hasta dos decimales.'; end if;
  if length(trim(coalesce(entry_concept,''))) not between 1 and 500 then raise exception 'El concepto es obligatorio (hasta 500 caracteres).'; end if;
  if length(coalesce(entry_counterparty,''))>200 or length(coalesce(entry_document_number,''))>100 or length(coalesce(entry_notes,''))>4000 then
    raise exception 'El texto ingresado es demasiado largo.';
  end if;
  if not exists(select 1 from cometa_categories c where c.id=entry_category_id and c.organization_id=target_organization_id and c.kind=movement_kind) then
    raise exception 'La categoria no corresponde a este movimiento u organizacion.';
  end if;
  if receipt_path is not null then
    if receipt_path not like 'org/'||target_organization_id::text||'/cometa/'||operation_id::text||'/%'
      or nullif(trim(receipt_name),'') is null
      or not exists(select 1 from storage.objects o where o.bucket_id='receipts' and o.name=receipt_path) then
      raise exception 'El comprobante no existe o no corresponde a esta organizacion.';
    end if;
  elsif receipt_name is not null then raise exception 'Falta el archivo del comprobante.'; end if;
  movement_args:=jsonb_build_array(movement_kind,entry_date,entry_category_id,entry_amount,entry_currency,trim(entry_concept),
    nullif(trim(entry_counterparty),''),nullif(trim(entry_document_number),''),nullif(trim(entry_notes),''),receipt_path,receipt_name);
  signature:=md5((case when entry_contact_id is null then movement_args else movement_args||jsonb_build_array(entry_contact_id) end)::text);
  perform pg_advisory_xact_lock(hashtextextended(target_organization_id::text||operation_id::text,0));
  select * into saved from cometa_movements m where m.organization_id=target_organization_id and m.operation_id=register_cometa_movement_with_contact.operation_id;
  if found then
    if saved.request_hash<>signature then raise exception 'La operacion ya fue usada con otros datos.'; end if;
    return saved;
  end if;
  if entry_contact_id is not null then
    select c.id into linked_contact_id from cometa_suppliers c
    where c.organization_id=target_organization_id and c.id=entry_contact_id and c.archived_at is null for share;
    if not found then raise exception 'El contacto ya no esta disponible en esta organizacion.'; end if;
  elsif nullif(trim(entry_counterparty),'') is not null then
    select c.id into linked_contact_id from cometa_suppliers c
    where c.organization_id=target_organization_id and c.archived_at is null
      and lower(regexp_replace(trim(c.name),'\s+',' ','g'))=lower(regexp_replace(trim(entry_counterparty),'\s+',' ','g'))
    for share;
  end if;
  insert into cometa_movements(organization_id,kind,movement_date,category_id,concept,counterparty,contact_id,document_number,notes,amount,currency,
    receipt_path,receipt_name,operation_id,request_hash,created_by)
  values(target_organization_id,movement_kind,entry_date,entry_category_id,trim(entry_concept),nullif(trim(entry_counterparty),''),linked_contact_id,
    nullif(trim(entry_document_number),''),nullif(trim(entry_notes),''),entry_amount,entry_currency,receipt_path,receipt_name,operation_id,signature,auth.uid())
  returning * into saved;
  insert into audit_logs(organization_id,actor_user_id,action,entity_type,entity_id,new_values)
  values(target_organization_id,auth.uid(),'cometa_movement_registered','cometa_movement',saved.id,to_jsonb(saved));
  return saved;
end;
$$;

create or replace function public.register_cometa_movement(
  target_organization_id uuid, movement_kind text, entry_date date, entry_category_id uuid,
  entry_amount numeric, entry_currency text, entry_concept text,
  entry_counterparty text default null, entry_document_number text default null,
  entry_notes text default null, receipt_path text default null, receipt_name text default null,
  operation_id uuid default null
)
returns cometa_movements language sql security invoker set search_path=public as $$
  select public.register_cometa_movement_with_contact(target_organization_id,movement_kind,entry_date,entry_category_id,
    entry_amount,entry_currency,entry_concept,entry_counterparty,entry_document_number,entry_notes,receipt_path,receipt_name,operation_id);
$$;

create or replace function public.link_cometa_movement_contact(target_organization_id uuid,target_movement_id uuid,target_contact_id uuid)
returns void language plpgsql security definer set search_path=public as $$
declare prior cometa_movements; selected_contact cometa_suppliers;
begin
 if auth.uid() is null or not has_org_role(target_organization_id,array['owner','admin','editor']::app_role[]) then
  raise exception 'No tenes permisos para vincular movimientos.';
 end if;
 select * into prior from cometa_movements m
 where m.organization_id=target_organization_id and m.id=target_movement_id and m.status='valid' for update;
 if not found then raise exception 'El movimiento no esta disponible.'; end if;
 if prior.contact_id is not null then
  if prior.contact_id=target_contact_id then return; end if;
  raise exception 'El movimiento ya tiene un contacto vinculado.';
 end if;
 select * into selected_contact from cometa_suppliers c
 where c.organization_id=target_organization_id and c.id=target_contact_id and c.archived_at is null for share;
 if not found then raise exception 'El contacto ya no esta disponible en esta organizacion.'; end if;
 update cometa_movements set contact_id=selected_contact.id,counterparty=coalesce(nullif(trim(prior.counterparty),''),selected_contact.name)
 where id=prior.id;
 insert into audit_logs(organization_id,actor_user_id,action,entity_type,entity_id,old_values,new_values)
 values(target_organization_id,auth.uid(),'cometa_movement_contact_linked','cometa_movement',prior.id,
  jsonb_build_object('contact_id',prior.contact_id),jsonb_build_object('contact_id',selected_contact.id));
end;
$$;

revoke all on function public.register_cometa_movement_with_contact(uuid,text,date,uuid,numeric,text,text,text,text,text,text,text,uuid,uuid),
 public.link_cometa_movement_contact(uuid,uuid,uuid) from public,anon;
grant execute on function public.register_cometa_movement_with_contact(uuid,text,date,uuid,numeric,text,text,text,text,text,text,text,uuid,uuid),
 public.link_cometa_movement_contact(uuid,uuid,uuid) to authenticated;

commit;
