-- Avisos programables compartidos por organizacion. Santiago conserva su mecanismo automatico.
begin;
create table if not exists scheduled_reminders (
 id uuid primary key,
 organization_id uuid not null references organizations(id) on delete cascade,
 title text not null check(length(trim(title)) between 1 and 200),
 detail text not null default '' check(length(detail)<=2000),
 start_date date not null,
 repeat_unit text not null check(repeat_unit in ('once','day','week','month','year')),
 repeat_every integer not null default 1 check(repeat_every between 1 and 365),
 next_due_date date,
 snoozed_until date,
 last_completed_due_date date,
 last_completed_at timestamptz,
 last_completed_by uuid references profiles(id),
 archived_at timestamptz,
 revision integer not null default 1,
 created_at timestamptz not null default now(),
 created_by uuid references profiles(id),
 updated_at timestamptz not null default now(),
 check(next_due_date is null or next_due_date>=start_date)
);
create index if not exists scheduled_reminders_due_idx on scheduled_reminders(organization_id,next_due_date) where archived_at is null;
alter table scheduled_reminders enable row level security;
drop policy if exists scheduled_reminders_read on scheduled_reminders;
create policy scheduled_reminders_read on scheduled_reminders for select to authenticated using(is_org_member(organization_id));
revoke all on scheduled_reminders from public,anon,authenticated;
grant select on scheduled_reminders to authenticated;

create or replace function scheduled_reminder_today()
returns date language sql stable set search_path=public as $$
 select (now() at time zone 'America/Argentina/Buenos_Aires')::date;
$$;

-- La secuencia se ancla a la fecha inicial, no al dia en que se completa el aviso.
-- El 31 se ajusta al ultimo dia de meses cortos y vuelve al 31 cuando corresponde.
create or replace function scheduled_reminder_next_date(first_date date,unit text,every_count integer,after_date date)
returns date language plpgsql immutable strict set search_path=public as $$
declare months_step integer; elapsed integer; step_count integer; candidate date;
begin
 if first_date>after_date then return first_date; end if;
 if unit='once' then return null; end if;
 if every_count not between 1 and 365 or unit not in ('day','week','month','year') then raise exception 'Repeticion invalida.'; end if;
 if unit in ('day','week') then
  elapsed:=every_count*case when unit='week' then 7 else 1 end;
  return first_date+((after_date-first_date)/elapsed+1)*elapsed;
 end if;
 months_step:=every_count*case when unit='year' then 12 else 1 end;
 elapsed:=(extract(year from after_date)::integer-extract(year from first_date)::integer)*12+extract(month from after_date)::integer-extract(month from first_date)::integer;
 step_count:=greatest(0,elapsed/months_step);
 candidate:=(first_date+make_interval(months=>step_count*months_step))::date;
 if candidate<=after_date then candidate:=(first_date+make_interval(months=>(step_count+1)*months_step))::date; end if;
 return candidate;
end $$;
revoke all on function scheduled_reminder_today(),scheduled_reminder_next_date(date,text,integer,date) from public,anon,authenticated;

create or replace function get_scheduled_reminders(target_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare today date:=scheduled_reminder_today(); result jsonb;
begin
 if not is_org_member(target_organization_id) then raise exception 'No tenes permisos para ver los recordatorios.'; end if;
 select jsonb_build_object('today',today,'reminders',coalesce(jsonb_agg(to_jsonb(r)||jsonb_build_object('visible',
  r.next_due_date is not null and r.next_due_date<=today and (r.snoozed_until is null or r.snoozed_until<=today))
  order by r.next_due_date nulls last,r.created_at,r.id),'[]'::jsonb)) into result
 from scheduled_reminders r where r.organization_id=target_organization_id and r.archived_at is null;
 return result;
end $$;

create or replace function save_scheduled_reminder(
 target_organization_id uuid,target_reminder_id uuid,entry_title text,entry_detail text,
 entry_start_date date,entry_repeat_unit text,entry_repeat_every integer,expected_revision integer default 0
)
returns jsonb language plpgsql security definer set search_path=public as $$
declare previous scheduled_reminders; saved scheduled_reminders; schedule_changed boolean;
begin
 if auth.uid() is null or not has_org_role(target_organization_id,array['owner','admin','editor']::app_role[]) then raise exception 'No tenes permisos para programar recordatorios.'; end if;
 if target_reminder_id is null or entry_title is null or length(trim(entry_title)) not between 1 and 200 or length(coalesce(entry_detail,''))>2000 then raise exception 'Completa un titulo de hasta 200 caracteres y un detalle de hasta 2000.'; end if;
 if entry_start_date is null or entry_start_date<'1900-01-01'::date or entry_start_date>'9999-12-31'::date or entry_repeat_unit is null or entry_repeat_unit not in ('once','day','week','month','year') or entry_repeat_every is null or entry_repeat_every not between 1 and 365 or entry_repeat_unit='once' and entry_repeat_every<>1 then raise exception 'Revisa la fecha y la repeticion del recordatorio.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_organization_id::text,89));
 select * into previous from scheduled_reminders r where r.id=target_reminder_id;
 if found then
  if previous.organization_id<>target_organization_id or previous.archived_at is not null then raise exception 'El recordatorio no esta disponible.'; end if;
  if previous.title=trim(entry_title) and previous.detail=trim(coalesce(entry_detail,'')) and previous.start_date=entry_start_date and previous.repeat_unit=entry_repeat_unit and previous.repeat_every=entry_repeat_every then return get_scheduled_reminders(target_organization_id); end if;
  if previous.revision is distinct from expected_revision then raise exception 'El recordatorio cambio. Cerra y volve a abrirlo antes de editar.'; end if;
  schedule_changed:=previous.start_date<>entry_start_date or previous.repeat_unit<>entry_repeat_unit or previous.repeat_every<>entry_repeat_every;
  update scheduled_reminders set title=trim(entry_title),detail=trim(coalesce(entry_detail,'')),start_date=entry_start_date,repeat_unit=entry_repeat_unit,repeat_every=entry_repeat_every,
   next_due_date=case when schedule_changed then entry_start_date else next_due_date end,
   snoozed_until=case when schedule_changed then null else snoozed_until end,revision=revision+1,updated_at=now()
  where id=target_reminder_id returning * into saved;
 else
  if expected_revision is distinct from 0 then raise exception 'El recordatorio no esta disponible.'; end if;
  insert into scheduled_reminders(id,organization_id,title,detail,start_date,repeat_unit,repeat_every,next_due_date,created_by)
  values(target_reminder_id,target_organization_id,trim(entry_title),trim(coalesce(entry_detail,'')),entry_start_date,entry_repeat_unit,entry_repeat_every,entry_start_date,auth.uid()) returning * into saved;
 end if;
 insert into audit_logs(organization_id,actor_user_id,action,entity_type,entity_id,old_values,new_values)
 values(target_organization_id,auth.uid(),'scheduled_reminder_saved','scheduled_reminder',saved.id,case when previous.id is not null then to_jsonb(previous) else null end,to_jsonb(saved));
 return get_scheduled_reminders(target_organization_id);
end $$;

create or replace function act_scheduled_reminder(target_organization_id uuid,target_reminder_id uuid,target_due_date date,reminder_action text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare today date:=scheduled_reminder_today(); previous scheduled_reminders; saved scheduled_reminders;
begin
 if auth.uid() is null or not has_org_role(target_organization_id,array['owner','admin','editor']::app_role[]) then raise exception 'No tenes permisos para actualizar recordatorios.'; end if;
 if reminder_action is null or reminder_action not in ('snooze','complete') then raise exception 'Elegi posponer o completar.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_organization_id::text,89));
 select * into previous from scheduled_reminders r where r.id=target_reminder_id and r.organization_id=target_organization_id and r.archived_at is null for update;
 if not found then raise exception 'El recordatorio no esta disponible.'; end if;
 if target_due_date is null then raise exception 'Actualiza el recordatorio antes de continuar.'; end if;
 -- Completar prevalece sobre acciones que lleguen tarde desde otra pantalla.
 if previous.last_completed_due_date=target_due_date and previous.next_due_date is distinct from target_due_date then return get_scheduled_reminders(target_organization_id); end if;
 if previous.next_due_date is distinct from target_due_date then raise exception 'La fecha del recordatorio cambio. Actualiza el aviso antes de continuar.'; end if;
 if target_due_date>today then raise exception 'El recordatorio todavia no llego a su fecha.'; end if;
 if reminder_action='snooze' and previous.snoozed_until=today+1 then return get_scheduled_reminders(target_organization_id); end if;
 update scheduled_reminders set
  snoozed_until=case when reminder_action='snooze' then today+1 else null end,
  next_due_date=case when reminder_action='complete' then scheduled_reminder_next_date(start_date,repeat_unit,repeat_every,today) else next_due_date end,
  last_completed_due_date=case when reminder_action='complete' then next_due_date else last_completed_due_date end,
  last_completed_at=case when reminder_action='complete' then now() else last_completed_at end,
  last_completed_by=case when reminder_action='complete' then auth.uid() else last_completed_by end,
  revision=revision+1,updated_at=now()
 where id=target_reminder_id returning * into saved;
 insert into audit_logs(organization_id,actor_user_id,action,entity_type,entity_id,old_values,new_values)
 values(target_organization_id,auth.uid(),case when reminder_action='complete' then 'scheduled_reminder_completed' else 'scheduled_reminder_snoozed' end,'scheduled_reminder',saved.id,to_jsonb(previous),to_jsonb(saved));
 return get_scheduled_reminders(target_organization_id);
end $$;

create or replace function archive_scheduled_reminder(target_organization_id uuid,target_reminder_id uuid,expected_revision integer)
returns jsonb language plpgsql security definer set search_path=public as $$
declare previous scheduled_reminders; saved scheduled_reminders;
begin
 if auth.uid() is null or not has_org_role(target_organization_id,array['owner','admin','editor']::app_role[]) then raise exception 'No tenes permisos para eliminar recordatorios.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_organization_id::text,89));
 select * into previous from scheduled_reminders r where r.id=target_reminder_id and r.organization_id=target_organization_id;
 if not found then raise exception 'El recordatorio no esta disponible.'; end if;
 if previous.archived_at is not null then return get_scheduled_reminders(target_organization_id); end if;
 if previous.revision is distinct from expected_revision then raise exception 'El recordatorio cambio. Actualiza la lista antes de eliminarlo.'; end if;
 update scheduled_reminders set archived_at=now(),revision=revision+1,updated_at=now() where id=target_reminder_id returning * into saved;
 insert into audit_logs(organization_id,actor_user_id,action,entity_type,entity_id,old_values,new_values)
 values(target_organization_id,auth.uid(),'scheduled_reminder_archived','scheduled_reminder',saved.id,to_jsonb(previous),to_jsonb(saved));
 return get_scheduled_reminders(target_organization_id);
end $$;
revoke all on function get_scheduled_reminders(uuid),save_scheduled_reminder(uuid,uuid,text,text,date,text,integer,integer),act_scheduled_reminder(uuid,uuid,date,text),archive_scheduled_reminder(uuid,uuid,integer) from public,anon;
grant execute on function get_scheduled_reminders(uuid),save_scheduled_reminder(uuid,uuid,text,text,date,text,integer,integer),act_scheduled_reminder(uuid,uuid,date,text),archive_scheduled_reminder(uuid,uuid,integer) to authenticated;
do $$ begin
 if exists(select 1 from pg_publication where pubname='supabase_realtime') and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='scheduled_reminders') then
  alter publication supabase_realtime add table scheduled_reminders;
 end if;
end $$;
commit;
