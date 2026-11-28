-- Defense-in-depth participant gate for a future real-patient CGM pilot.
-- Apply only to isolated homologation until clinical, privacy, security, and
-- cohort approvals explicitly authorize a production rollout.

create table endo_private.cgm_pilot_participants (
  user_id uuid not null references auth.users(id) on delete cascade,
  participant_role text not null check (participant_role in ('patient', 'professional')),
  granted_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  primary key (user_id, participant_role),
  check (expires_at is null or expires_at > granted_at),
  check (revoked_at is null or revoked_at >= granted_at)
);

alter table endo_private.cgm_pilot_participants enable row level security;
-- Deliberately no client policies: the allowlist is admin-only and default-deny.
revoke all on endo_private.cgm_pilot_participants from public, anon, authenticated;
grant select, insert, update, delete on endo_private.cgm_pilot_participants to service_role;

create table endo_private.cgm_pilot_access_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  participant_role text not null check (participant_role in ('patient', 'professional')),
  action text not null check (action in ('granted', 'renewed', 'revoked')),
  changed_by uuid references auth.users(id) on delete set null,
  occurred_at timestamptz not null default now()
);

alter table endo_private.cgm_pilot_access_events enable row level security;
-- Deliberately no client policies: the audit ledger is admin-only and default-deny.
revoke all on endo_private.cgm_pilot_access_events from public, anon, authenticated;
grant select on endo_private.cgm_pilot_access_events to service_role;

create function endo_private.cgm_pilot_user_is_active(p_user_id uuid, p_role text)
returns boolean
language sql stable security definer set search_path = '' as $$
  select p_role in ('patient', 'professional') and exists (
    select 1
    from endo_private.cgm_pilot_participants participant
    where participant.user_id = p_user_id
      and participant.participant_role = p_role
      and participant.revoked_at is null
      and (participant.expires_at is null or participant.expires_at > now())
  );
$$;

create function endo_private.cgm_pilot_self_access(p_role text)
returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null
    and endo_private.cgm_pilot_user_is_active(auth.uid(), p_role);
$$;

revoke all on function endo_private.cgm_pilot_user_is_active(uuid, text) from public, anon, authenticated;
revoke all on function endo_private.cgm_pilot_self_access(text) from public, anon, authenticated;
grant execute on function endo_private.cgm_pilot_self_access(text) to authenticated;

create function public.endo_cgm_pilot_access(p_actor_id uuid)
returns jsonb
language plpgsql security invoker set search_path = '' as $$
begin
  if auth.uid() is null or auth.uid() is distinct from p_actor_id then
    raise insufficient_privilege using message = 'Authenticated account changed';
  end if;
  return jsonb_build_object(
    'patient', endo_private.cgm_pilot_self_access('patient'),
    'professional', endo_private.cgm_pilot_self_access('professional')
  );
end;
$$;

revoke all on function public.endo_cgm_pilot_access(uuid) from public, anon, authenticated;
grant execute on function public.endo_cgm_pilot_access(uuid) to authenticated;

create function endo_private.log_cgm_pilot_participant_change()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare change_action text;
begin
  if tg_op = 'INSERT' then
    change_action := 'granted';
  elsif old.revoked_at is null and new.revoked_at is not null then
    change_action := 'revoked';
  else
    change_action := 'renewed';
  end if;

  insert into endo_private.cgm_pilot_access_events
    (user_id, participant_role, action, changed_by)
  values (new.user_id, new.participant_role, change_action, auth.uid());
  return new;
end;
$$;

revoke all on function endo_private.log_cgm_pilot_participant_change() from public, anon, authenticated;
create trigger cgm_pilot_participant_change_log
after insert or update on endo_private.cgm_pilot_participants
for each row execute function endo_private.log_cgm_pilot_participant_change();

create function endo_private.enforce_cgm_pilot_participant()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare actor_id uuid := auth.uid(); target_patient_id uuid; required_role text;
begin
  if tg_op = 'DELETE' and actor_id is null then
    return old;
  end if;

  if tg_op = 'DELETE' then
    target_patient_id := old.patient_id;
  else
    target_patient_id := new.patient_id;
  end if;

  -- Deleting a report nulls this optional audit-log foreign key. Keep the log
  -- while allowing only the patient to complete that deletion workflow.
  if tg_table_name = 'patient_cgm_pdf_access_logs'
    and tg_op = 'UPDATE'
    and to_jsonb(old)->>'report_id' is not null
    and to_jsonb(new)->>'report_id' is null then
    if actor_id is distinct from target_patient_id
      or not endo_private.cgm_pilot_user_is_active(target_patient_id, 'patient') then
      raise insufficient_privilege using message = 'Active patient account required';
    end if;
    return new;
  end if;

  if tg_table_name = 'patient_cgm_access_logs' then
    required_role := 'professional';
    if actor_id is null or new.doctor_id is distinct from actor_id then
      raise insufficient_privilege using message = 'Authenticated professional account required';
    end if;
  elsif tg_table_name = 'patient_cgm_pdf_access_logs' then
    if actor_id is null or new.actor_id is distinct from actor_id then
      raise insufficient_privilege using message = 'Authenticated account required';
    end if;
    required_role := case when actor_id = target_patient_id then 'patient' else 'professional' end;
  else
    required_role := 'patient';
    if actor_id is null or actor_id is distinct from target_patient_id then
      raise insufficient_privilege using message = 'Patient account required';
    end if;
  end if;

  if not endo_private.cgm_pilot_user_is_active(target_patient_id, 'patient')
    or not endo_private.cgm_pilot_user_is_active(actor_id, required_role) then
    raise insufficient_privilege using message = 'Active CGM pilot invitation required';
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

revoke all on function endo_private.enforce_cgm_pilot_participant() from public, anon, authenticated;

do $$
declare table_name text;
begin
  foreach table_name in array array[
    'patient_cgm_consents', 'patient_cgm_consent_events',
    'patient_cgm_imports', 'patient_cgm_readings',
    'patient_cgm_access_logs', 'patient_cgm_pdf_reports',
    'patient_cgm_pdf_access_logs'
  ] loop
    execute format(
      'create trigger %I before insert or update or delete on public.%I for each row execute function endo_private.enforce_cgm_pilot_participant()',
      table_name || '_pilot_participant_gate', table_name
    );
  end loop;
end;
$$;

do $$
declare table_name text;
begin
  foreach table_name in array array[
    'patient_cgm_consents', 'patient_cgm_consent_events',
    'patient_cgm_imports', 'patient_cgm_readings',
    'patient_cgm_access_logs'
  ] loop
    execute format('drop policy if exists %I on public.%I', table_name || '_patient_read_own', table_name);
    execute format(
      'create policy %I on public.%I for select to authenticated using (patient_id = (select auth.uid()) and (select endo_private.cgm_pilot_self_access(''patient'')))',
      table_name || '_patient_read_own', table_name
    );
  end loop;
end;
$$;

drop policy if exists patient_cgm_pdf_reports_read_self on public.patient_cgm_pdf_reports;
create policy patient_cgm_pdf_reports_read_self on public.patient_cgm_pdf_reports
  for select to authenticated
  using (
    patient_id = (select auth.uid())
    and deleted_at is null
    and (select endo_private.cgm_pilot_self_access('patient'))
  );

drop policy if exists patient_cgm_pdf_access_logs_read_self on public.patient_cgm_pdf_access_logs;
create policy patient_cgm_pdf_access_logs_read_self on public.patient_cgm_pdf_access_logs
  for select to authenticated
  using (
    patient_id = (select auth.uid())
    and (select endo_private.cgm_pilot_self_access('patient'))
  );

drop policy if exists endo_cgm_pdf_patient_upload on storage.objects;
create policy endo_cgm_pdf_patient_upload on storage.objects
  for insert to authenticated with check (
    bucket_id = 'endo-cgm-libre-pdf'
    and split_part(name, '/', 1) = (select auth.uid())::text
    and split_part(name, '/', 2) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$'
    and split_part(name, '/', 3) = ''
    and (select endo_private.cgm_pilot_self_access('patient'))
  );

drop policy if exists endo_cgm_pdf_patient_orphan_cleanup on storage.objects;
create policy endo_cgm_pdf_patient_orphan_cleanup on storage.objects
  for delete to authenticated using (
    bucket_id = 'endo-cgm-libre-pdf'
    and split_part(name, '/', 1) = (select auth.uid())::text
    and (select endo_private.cgm_pilot_self_access('patient'))
  );
