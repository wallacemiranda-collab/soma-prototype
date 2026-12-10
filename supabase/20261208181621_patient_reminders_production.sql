-- Fresh production schema. Provision endo_production_project_id in Vault
-- with the exact production project reference before applying this migration.
do $$
declare
  v_project_marker text;
  v_homologation_project text;
begin
  if to_regclass('vault.decrypted_secrets') is null then
    raise exception 'Vault is required to verify the production project marker.';
  end if;
  if to_regprocedure('public.endo_homologation_info()') is not null then
    execute $homologation$
      select coalesce(public.endo_homologation_info()->>'project_id', '')
    $homologation$ into v_homologation_project;
    if v_homologation_project = 'ctcsolobseerqnddahun' then
      raise exception 'Production reminder migration cannot run on homologation.';
    end if;
  end if;
  select decrypted_secret into v_project_marker
  from vault.decrypted_secrets
  where name = 'endo_production_project_id';
  if v_project_marker is distinct from 'trlwhngxqfgksiponpzk' then
    raise exception 'Production reminder migration requires the verified production project marker.';
  end if;
  if to_regclass('public.patient_reminder_schedules') is not null
     or to_regclass('public.patient_reminder_push_subscriptions') is not null
     or to_regclass('public.patient_reminder_dispatches') is not null
     or to_regclass('public.patient_reminder_delivery_attempts') is not null
     or to_regclass('public.patient_reminder_maintenance_state') is not null
     or to_regprocedure('public.endo_clear_patient_reminder_subscriptions()') is not null
     or to_regprocedure('public.endo_validate_patient_reminder_time_zone()') is not null
     or to_regprocedure('public.endo_reminder_vapid_credentials()') is not null
     or to_regprocedure('public.endo_reminder_dispatch_token()') is not null
     or to_regprocedure('public.endo_save_patient_reminder_schedule_v2(jsonb,boolean,text)') is not null
     or to_regprocedure('public.endo_revoke_patient_reminder_schedule_v2()') is not null
     or to_regprocedure('public.endo_upsert_patient_reminder_push_subscription_v2(jsonb,boolean,text)') is not null
     or to_regprocedure('public.endo_remove_patient_reminder_push_subscription_v2(text)') is not null
     or to_regprocedure('public.endo_claim_due_patient_reminder_deliveries_v2(timestamptz,integer)') is not null
     or to_regprocedure('public.endo_finish_patient_reminder_delivery_v2(uuid,text,smallint)') is not null
     or to_regprocedure('public.endo_prune_patient_reminder_history()') is not null
     or to_regprocedure('public.endo_claim_patient_reminder_history_prune_slot(date)') is not null then
    raise exception 'Reminder objects already exist; review the production catalog before applying.';
  end if;
end;
$$;

create table public.patient_reminder_schedules (
  patient_id uuid primary key references public.profiles(id) on delete cascade,
  enabled boolean not null default false,
  frequency text not null default 'daily'
    check (frequency in ('daily', 'weekly', 'fortnightly')),
  weekday smallint,
  reminder_time time not null default time '20:00',
  time_zone text not null default 'America/Sao_Paulo'
    check (char_length(time_zone) between 1 and 80),
  quiet_hours_enabled boolean not null default true,
  quiet_start time not null default time '22:00',
  quiet_end time not null default time '07:00',
  consent_version text
    check (consent_version is null or char_length(consent_version) between 1 and 80),
  consented_at timestamptz,
  consent_revoked_at timestamptz,
  activated_local_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint patient_reminder_schedule_weekday check (
    (frequency = 'daily' and weekday is null)
    or (
      frequency in ('weekly', 'fortnightly')
      and weekday is not null
      and weekday between 0 and 6
    )
  ),
  constraint patient_reminder_schedule_quiet_hours check (
    not quiet_hours_enabled or quiet_start <> quiet_end
  ),
  constraint patient_reminder_schedule_outside_quiet check (
    not quiet_hours_enabled or not (
      (quiet_start < quiet_end
        and reminder_time >= quiet_start and reminder_time < quiet_end)
      or
      (quiet_start > quiet_end
        and (reminder_time >= quiet_start or reminder_time < quiet_end))
    )
  ),
  constraint patient_reminder_schedule_consent check (
    (consented_at is null or consent_version is not null)
    and (not enabled or (
      consented_at is not null
      and consent_revoked_at is null
      and (frequency <> 'fortnightly' or activated_local_date is not null)
    ))
    and (consent_revoked_at is null or not enabled)
  )
);

-- Push-device records are created fresh and cascade with the patient's schedule.
create table public.patient_reminder_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null
    references public.patient_reminder_schedules(patient_id) on delete cascade,
  endpoint text not null unique
    check (char_length(endpoint) between 1 and 2048),
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{32,255}$'),
  auth_secret text not null check (auth_secret ~ '^[A-Za-z0-9_-]{16,128}$'),
  consent_version text not null
    check (consent_version = 'endo-reminder-push-v1'),
  consented_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index patient_reminder_push_subscriptions_patient_idx
  on public.patient_reminder_push_subscriptions(patient_id);

-- Vault-backed credentials are retrievable only by the dispatcher service role.
create or replace function public.endo_reminder_vapid_credentials()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_credentials jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required.' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'publicKey', max(decrypted_secret) filter (where name = 'endo_reminder_vapid_public_key'),
    'privateKey', max(decrypted_secret) filter (where name = 'endo_reminder_vapid_private_key')
  ) into v_credentials
  from vault.decrypted_secrets
  where name in ('endo_reminder_vapid_public_key', 'endo_reminder_vapid_private_key');
  if v_credentials->>'publicKey' is null or v_credentials->>'privateKey' is null then
    raise exception 'Push credentials are not configured.' using errcode = '55000';
  end if;
  return v_credentials;
end;
$$;
revoke all on function public.endo_reminder_vapid_credentials()
  from public, anon, authenticated, service_role;
grant execute on function public.endo_reminder_vapid_credentials() to service_role;

create or replace function public.endo_reminder_dispatch_token()
returns text language plpgsql security definer set search_path = '' as $$
declare v_secret text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required.' using errcode = '42501';
  end if;
  select decrypted_secret into v_secret
  from vault.decrypted_secrets where name = 'endo_reminder_dispatch_token';
  if v_secret is null then
    raise exception 'Dispatch token is not configured.' using errcode = '55000';
  end if;
  return v_secret;
end;
$$;
revoke all on function public.endo_reminder_dispatch_token()
  from public, anon, authenticated, service_role;
grant execute on function public.endo_reminder_dispatch_token() to service_role;

create table public.patient_reminder_dispatches (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.profiles(id) on delete cascade,
  local_date date not null,
  scheduled_at timestamptz not null,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'sent', 'failed', 'expired', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint patient_reminder_one_dispatch_per_patient_day
    unique (patient_id, local_date)
);

create table public.patient_reminder_delivery_attempts (
  id uuid primary key default gen_random_uuid(),
  dispatch_id uuid not null
    references public.patient_reminder_dispatches(id) on delete cascade,
  subscription_id uuid not null
    references public.patient_reminder_push_subscriptions(id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'sent', 'failed', 'expired', 'cancelled')),
  attempts smallint not null default 0 check (attempts between 0 and 3),
  next_attempt_at timestamptz not null default now(),
  response_status smallint check (response_status between 100 and 599),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint patient_reminder_one_attempt_per_device
    unique (dispatch_id, subscription_id)
);

create index patient_reminder_dispatches_due_idx
  on public.patient_reminder_dispatches (scheduled_at)
  where status in ('pending', 'failed');
create index patient_reminder_dispatches_purge_idx
  on public.patient_reminder_dispatches (scheduled_at);
create index patient_reminder_delivery_attempts_due_idx
  on public.patient_reminder_delivery_attempts (next_attempt_at)
  where status in ('pending', 'failed');

create or replace function public.endo_clear_patient_reminder_subscriptions()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (old.enabled and not new.enabled)
     or (old.consent_revoked_at is null and new.consent_revoked_at is not null) then
    update public.patient_reminder_dispatches
    set status = 'cancelled', updated_at = now()
    where patient_id = new.patient_id
      and status in ('pending', 'processing', 'failed');
    delete from public.patient_reminder_push_subscriptions
    where patient_id = new.patient_id;
  end if;
  return new;
end;
$$;

revoke all on function public.endo_clear_patient_reminder_subscriptions()
  from public, anon, authenticated;

create trigger patient_reminder_schedule_disable_clears_subscriptions
  after update of enabled, consent_revoked_at
  on public.patient_reminder_schedules
  for each row
  execute function public.endo_clear_patient_reminder_subscriptions();

create or replace function public.endo_validate_patient_reminder_time_zone()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (
    select 1 from pg_catalog.pg_timezone_names where name = new.time_zone
  ) then
    raise exception 'Invalid time zone.' using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke all on function public.endo_validate_patient_reminder_time_zone()
  from public, anon, authenticated;

create trigger patient_reminder_schedule_valid_time_zone
  before insert or update of time_zone
  on public.patient_reminder_schedules
  for each row
  execute function public.endo_validate_patient_reminder_time_zone();

alter table public.patient_reminder_schedules enable row level security;
alter table public.patient_reminder_push_subscriptions enable row level security;
alter table public.patient_reminder_dispatches enable row level security;
alter table public.patient_reminder_delivery_attempts enable row level security;

create policy "Patients read their own reminder schedule"
  on public.patient_reminder_schedules for select to authenticated
  using ((select auth.uid()) = patient_id);
create policy "Patients read their own reminder devices"
  on public.patient_reminder_push_subscriptions for select to authenticated
  using ((select auth.uid()) = patient_id);
create policy "Patients read their own reminder dispatches"
  on public.patient_reminder_dispatches for select to authenticated
  using ((select auth.uid()) = patient_id);

revoke all on public.patient_reminder_schedules,
  public.patient_reminder_push_subscriptions,
  public.patient_reminder_dispatches,
  public.patient_reminder_delivery_attempts
  from public, anon, authenticated;
grant select on public.patient_reminder_schedules,
  public.patient_reminder_dispatches to authenticated;
grant select (id, patient_id, endpoint)
  on public.patient_reminder_push_subscriptions to authenticated;
grant select, insert, update, delete on public.patient_reminder_schedules,
  public.patient_reminder_push_subscriptions,
  public.patient_reminder_dispatches,
  public.patient_reminder_delivery_attempts to service_role;

create or replace function public.endo_save_patient_reminder_schedule_v2(
  p_schedule jsonb,
  p_consent_accepted boolean,
  p_consent_version text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_patient_id uuid := (select auth.uid());
  v_frequency text;
  v_weekday smallint;
  v_reminder_time time;
  v_time_zone text;
  v_quiet_enabled boolean;
  v_quiet_start time;
  v_quiet_end time;
  v_local_date date;
  v_activated_local_date date;
  v_previous public.patient_reminder_schedules%rowtype;
begin
  if v_patient_id is null then
    raise exception 'Authenticated patient required.' using errcode = '42501';
  end if;
  if p_consent_version is distinct from 'endo-reminders-v1' then
    raise exception 'Unsupported schedule consent version.' using errcode = '22023';
  end if;
  if p_consent_accepted is distinct from true then
    raise exception 'Patient consent is required.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_schedule) is distinct from 'object'
     or coalesce(p_schedule->>'frequency', '') not in ('daily', 'weekly', 'fortnightly')
     or coalesce(p_schedule->>'reminderTime', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
     or coalesce(p_schedule->>'timeZone', '') = ''
     or char_length(p_schedule->>'timeZone') > 80
     or jsonb_typeof(p_schedule->'quiet') is distinct from 'object'
     or jsonb_typeof(p_schedule->'quiet'->'enabled') is distinct from 'boolean'
     or coalesce(p_schedule->'quiet'->>'start', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
     or coalesce(p_schedule->'quiet'->>'end', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'Invalid reminder schedule.' using errcode = '22023';
  end if;

  v_frequency := p_schedule->>'frequency';
  v_time_zone := p_schedule->>'timeZone';
  v_quiet_enabled := (p_schedule->'quiet'->>'enabled')::boolean;
  v_reminder_time := (p_schedule->>'reminderTime')::time;
  v_quiet_start := (p_schedule->'quiet'->>'start')::time;
  v_quiet_end := (p_schedule->'quiet'->>'end')::time;
  if not exists (
    select 1 from pg_catalog.pg_timezone_names where name = v_time_zone
  ) then
    raise exception 'Invalid time zone.' using errcode = '22023';
  end if;
  if v_quiet_enabled and v_quiet_start = v_quiet_end then
    raise exception 'Quiet hours must differ.' using errcode = '22023';
  end if;
  if v_quiet_enabled and ((v_quiet_start < v_quiet_end
        and v_reminder_time >= v_quiet_start and v_reminder_time < v_quiet_end)
     or (v_quiet_start > v_quiet_end
        and (v_reminder_time >= v_quiet_start or v_reminder_time < v_quiet_end))) then
    raise exception 'Reminder time falls within quiet hours.' using errcode = '22023';
  end if;

  if v_frequency = 'daily' then
    if p_schedule ? 'weekday' and jsonb_typeof(p_schedule->'weekday') <> 'null' then
      raise exception 'Daily reminders do not use a weekday.' using errcode = '22023';
    end if;
    v_weekday := null;
  else
    if jsonb_typeof(p_schedule->'weekday') is distinct from 'number'
       or coalesce(p_schedule->>'weekday', '') !~ '^[0-6]$' then
      raise exception 'A valid weekday is required.' using errcode = '22023';
    end if;
    v_weekday := (p_schedule->>'weekday')::smallint;
  end if;

  select * into v_previous
  from public.patient_reminder_schedules
  where patient_id = v_patient_id
  for update;

  if v_frequency = 'fortnightly' then
    if v_previous.patient_id is not null
       and v_previous.frequency = 'fortnightly'
       and v_previous.weekday = v_weekday
       and v_previous.activated_local_date is not null
       and v_previous.consent_revoked_at is null then
      v_activated_local_date := v_previous.activated_local_date;
    else
      v_local_date := (now() at time zone v_time_zone)::date;
      v_activated_local_date := v_local_date
        + ((v_weekday - extract(dow from v_local_date)::integer + 7) % 7);
    end if;
  end if;

  if v_previous.patient_id is not null
     and (v_previous.frequency is distinct from v_frequency
       or v_previous.weekday is distinct from v_weekday
       or v_previous.reminder_time is distinct from v_reminder_time
       or v_previous.time_zone is distinct from v_time_zone
       or v_previous.quiet_hours_enabled is distinct from v_quiet_enabled
       or v_previous.quiet_start is distinct from v_quiet_start
       or v_previous.quiet_end is distinct from v_quiet_end) then
    update public.patient_reminder_delivery_attempts a
    set status = 'cancelled', updated_at = now()
    from public.patient_reminder_dispatches d
    where a.dispatch_id = d.id
      and d.patient_id = v_patient_id
      and d.status in ('pending', 'processing', 'failed')
      and a.status in ('pending', 'processing', 'failed');
    update public.patient_reminder_dispatches
    set status = 'cancelled', updated_at = now()
    where patient_id = v_patient_id
      and status in ('pending', 'processing', 'failed');
  end if;

  insert into public.patient_reminder_schedules (
    patient_id, enabled, frequency, weekday, reminder_time, time_zone,
    quiet_hours_enabled, quiet_start, quiet_end, consent_version, consented_at,
    consent_revoked_at, activated_local_date, updated_at
  ) values (
    v_patient_id, true, v_frequency, v_weekday, v_reminder_time, v_time_zone,
    v_quiet_enabled, v_quiet_start, v_quiet_end, 'endo-reminders-v1', now(),
    null, v_activated_local_date, now()
  )
  on conflict (patient_id) do update set
    enabled = true,
    frequency = excluded.frequency,
    weekday = excluded.weekday,
    reminder_time = excluded.reminder_time,
    time_zone = excluded.time_zone,
    quiet_hours_enabled = excluded.quiet_hours_enabled,
    quiet_start = excluded.quiet_start,
    quiet_end = excluded.quiet_end,
    consent_version = excluded.consent_version,
    consented_at = case
      when public.patient_reminder_schedules.consent_revoked_at is null
       and public.patient_reminder_schedules.consented_at is not null
        then public.patient_reminder_schedules.consented_at
      else now()
    end,
    consent_revoked_at = null,
    activated_local_date = excluded.activated_local_date,
    updated_at = now();
end;
$$;

create or replace function public.endo_revoke_patient_reminder_schedule_v2()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_patient_id uuid := (select auth.uid());
begin
  if v_patient_id is null then
    raise exception 'Authenticated patient required.' using errcode = '42501';
  end if;
  update public.patient_reminder_schedules
  set enabled = false,
      consent_revoked_at = now(),
      updated_at = now()
  where patient_id = v_patient_id;
end;
$$;

create or replace function public.endo_upsert_patient_reminder_push_subscription_v2(
  p_subscription jsonb,
  p_consent_accepted boolean,
  p_consent_version text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_patient_id uuid := (select auth.uid());
  v_endpoint text := p_subscription->>'endpoint';
  v_p256dh text := p_subscription->'keys'->>'p256dh';
  v_auth text := p_subscription->'keys'->>'auth';
  v_id uuid;
begin
  if v_patient_id is null then
    raise exception 'Authenticated patient required.' using errcode = '42501';
  end if;
  if p_consent_version is distinct from 'endo-reminder-push-v1' then
    raise exception 'Unsupported device consent version.' using errcode = '22023';
  end if;
  if p_consent_accepted is distinct from true then
    raise exception 'Device push consent is required.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_subscription) is distinct from 'object'
     or coalesce(v_endpoint, '') !~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|([a-z0-9-]+\.)?notify\.windows\.com)(/|$)'
     or char_length(v_endpoint) > 2048
     or coalesce(v_p256dh, '') !~ '^[A-Za-z0-9_-]{32,255}$'
     or coalesce(v_auth, '') !~ '^[A-Za-z0-9_-]{16,128}$' then
    raise exception 'Invalid push subscription.' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.patient_reminder_schedules s
    where s.patient_id = v_patient_id
      and s.enabled
      and s.consent_version = 'endo-reminders-v1'
      and s.consented_at is not null
      and s.consent_revoked_at is null
  ) then
    raise exception 'Enable and consent to a reminder schedule first.' using errcode = '42501';
  end if;

  insert into public.patient_reminder_push_subscriptions (
    patient_id, endpoint, p256dh, auth_secret, consent_version,
    consented_at, updated_at
  ) values (
    v_patient_id, v_endpoint, v_p256dh, v_auth,
    'endo-reminder-push-v1', now(), now()
  )
  on conflict (endpoint) do update set
    p256dh = excluded.p256dh,
    auth_secret = excluded.auth_secret,
    consent_version = excluded.consent_version,
    consented_at = now(),
    updated_at = now()
  where public.patient_reminder_push_subscriptions.patient_id = excluded.patient_id
  returning id into v_id;
  if v_id is null then
    raise exception 'Push endpoint belongs to another account.' using errcode = '42501';
  end if;
  return v_id;
end;
$$;

create or replace function public.endo_remove_patient_reminder_push_subscription_v2(
  p_endpoint text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_patient_id uuid := (select auth.uid());
begin
  if v_patient_id is null then
    raise exception 'Authenticated patient required.' using errcode = '42501';
  end if;
  delete from public.patient_reminder_push_subscriptions
  where patient_id = v_patient_id
    and (p_endpoint is null or endpoint = p_endpoint);
end;
$$;

revoke all on function public.endo_save_patient_reminder_schedule_v2(jsonb, boolean, text),
  public.endo_revoke_patient_reminder_schedule_v2(),
  public.endo_upsert_patient_reminder_push_subscription_v2(jsonb, boolean, text),
  public.endo_remove_patient_reminder_push_subscription_v2(text)
  from public, anon, authenticated, service_role;
grant execute on function public.endo_save_patient_reminder_schedule_v2(jsonb, boolean, text),
  public.endo_revoke_patient_reminder_schedule_v2(),
  public.endo_upsert_patient_reminder_push_subscription_v2(jsonb, boolean, text),
  public.endo_remove_patient_reminder_push_subscription_v2(text)
  to authenticated;

create or replace function public.endo_claim_due_patient_reminder_deliveries_v2(
  p_now timestamptz default now(),
  p_limit integer default 50
)
returns table (
  delivery_id uuid,
  subscription_id uuid,
  endpoint text,
  p256dh text,
  auth_secret text,
  scheduled_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception 'Service role required.' using errcode = '42501';
  end if;
  if p_now is null or p_limit < 1 or p_limit > 100 then
    raise exception 'Invalid delivery batch.' using errcode = '22023';
  end if;

  update public.patient_reminder_delivery_attempts a
  set status = 'failed',
      next_attempt_at = p_now,
      updated_at = p_now
  where a.status = 'processing'
    and a.updated_at < p_now - interval '5 minutes';

  update public.patient_reminder_delivery_attempts a
  set status = 'expired', updated_at = p_now
  from public.patient_reminder_dispatches d
  where a.dispatch_id = d.id
    and a.status in ('pending', 'failed', 'processing')
    and d.scheduled_at <= p_now - interval '2 hours';

  update public.patient_reminder_dispatches d
  set status = case
      when exists (
        select 1 from public.patient_reminder_delivery_attempts a
        where a.dispatch_id = d.id
          and (a.status in ('pending', 'processing')
            or (a.status = 'failed' and a.attempts < 3
              and a.next_attempt_at < d.scheduled_at + interval '2 hours'))
      ) then 'processing'
      when exists (
        select 1 from public.patient_reminder_delivery_attempts a
        where a.dispatch_id = d.id and a.status = 'sent'
      ) then 'sent'
      when exists (
        select 1 from public.patient_reminder_delivery_attempts a
        where a.dispatch_id = d.id and a.status = 'failed'
      ) then 'failed'
      else 'expired'
    end,
    updated_at = p_now
  where d.status = 'processing'
    and exists (
      select 1 from public.patient_reminder_delivery_attempts a
      where a.dispatch_id = d.id and a.status in ('failed', 'expired')
    );

  insert into public.patient_reminder_dispatches (
    patient_id, local_date, scheduled_at, status
  )
  select s.patient_id, due.local_date, due.scheduled_at, 'pending'
  from public.patient_reminder_schedules s

  cross join lateral (
    select (p_now at time zone s.time_zone)::date as local_date,
      (((p_now at time zone s.time_zone)::date + s.reminder_time)
        at time zone s.time_zone) as scheduled_at
  ) due
  where s.enabled
    and s.consented_at is not null
    and s.consent_version = 'endo-reminders-v1'
    and s.consent_revoked_at is null
    and exists (
      select 1 from public.patient_reminder_push_subscriptions ps
      where ps.patient_id = s.patient_id
        and ps.consent_version = 'endo-reminder-push-v1'
    )
    and due.scheduled_at <= p_now
    and due.scheduled_at > p_now - interval '2 hours'
    and case s.frequency
      when 'daily' then true
      when 'weekly' then extract(dow from due.local_date)::integer = s.weekday
      when 'fortnightly' then
        due.local_date >= s.activated_local_date
        and extract(dow from due.local_date)::integer = s.weekday
        and mod(due.local_date - s.activated_local_date, 14) = 0
      else false
    end
  on conflict (patient_id, local_date) do nothing;

  insert into public.patient_reminder_delivery_attempts (dispatch_id, subscription_id)
  select d.id, ps.id
  from public.patient_reminder_dispatches d
  join public.patient_reminder_schedules s on s.patient_id = d.patient_id
  join public.patient_reminder_push_subscriptions ps on ps.patient_id = d.patient_id

  where d.scheduled_at <= p_now
    and d.scheduled_at > p_now - interval '2 hours'
    and d.status in ('pending', 'processing', 'failed')
    and s.enabled
    and s.consented_at is not null
    and s.consent_version = 'endo-reminders-v1'
    and s.consent_revoked_at is null
    and ps.consent_version = 'endo-reminder-push-v1'
  on conflict on constraint patient_reminder_one_attempt_per_device do nothing;

  return query
  with ready as (
    select a.id
    from public.patient_reminder_delivery_attempts a
    join public.patient_reminder_dispatches d on d.id = a.dispatch_id
    join public.patient_reminder_schedules s on s.patient_id = d.patient_id
    where a.status in ('pending', 'failed')
      and s.enabled
      and s.consented_at is not null
      and s.consent_version = 'endo-reminders-v1'
      and s.consent_revoked_at is null
      and a.attempts < 3
      and a.next_attempt_at <= p_now
      and d.scheduled_at <= p_now
      and d.scheduled_at > p_now - interval '2 hours'
      and d.status in ('pending', 'processing', 'failed')
      and (
        not s.quiet_hours_enabled
        or not (
          (s.quiet_start < s.quiet_end
            and (p_now at time zone s.time_zone)::time >= s.quiet_start
            and (p_now at time zone s.time_zone)::time < s.quiet_end)
          or
          (s.quiet_start > s.quiet_end
            and ((p_now at time zone s.time_zone)::time >= s.quiet_start
              or (p_now at time zone s.time_zone)::time < s.quiet_end))
        )
      )
    order by a.next_attempt_at, a.created_at
    for update of a skip locked
    limit p_limit
  ), claimed as (
    update public.patient_reminder_delivery_attempts a
    set status = 'processing', attempts = a.attempts + 1, updated_at = p_now
    from ready r
    where a.id = r.id
    returning a.id, a.dispatch_id, a.subscription_id
  ), mark_dispatches as (
    update public.patient_reminder_dispatches d
    set status = 'processing', updated_at = p_now
    where d.id in (select c.dispatch_id from claimed c)
    returning d.id
  )
  select c.id, ps.id, ps.endpoint, ps.p256dh, ps.auth_secret, d.scheduled_at
  from claimed c
  join public.patient_reminder_push_subscriptions ps on ps.id = c.subscription_id
  join public.patient_reminder_dispatches d on d.id = c.dispatch_id;
end;
$$;

create or replace function public.endo_finish_patient_reminder_delivery_v2(
  p_delivery_id uuid,
  p_result text,
  p_response_status smallint default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dispatch_id uuid;
  v_subscription_id uuid;
  v_now timestamptz := now();
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception 'Service role required.' using errcode = '42501';
  end if;
  if p_result is null
     or p_result not in ('sent', 'failed', 'expired')
     or (p_response_status is not null and p_response_status not between 100 and 599) then
    raise exception 'Invalid delivery result.' using errcode = '22023';
  end if;

  update public.patient_reminder_delivery_attempts a
  set status = p_result,
      response_status = p_response_status,
      next_attempt_at = case
        when p_result = 'failed'
          then v_now + make_interval(mins => power(2, a.attempts)::integer)
        else a.next_attempt_at
      end,
      updated_at = v_now
  where a.id = p_delivery_id
    and a.status = 'processing'
  returning a.dispatch_id, a.subscription_id
    into v_dispatch_id, v_subscription_id;
  if v_dispatch_id is null then
    raise exception 'Delivery attempt is not processing.' using errcode = '22023';
  end if;

  if p_result = 'expired' then
    delete from public.patient_reminder_push_subscriptions
    where id = v_subscription_id;
  end if;

  update public.patient_reminder_dispatches d
  set status = case
      when exists (
        select 1 from public.patient_reminder_delivery_attempts a
        where a.dispatch_id = d.id
          and (a.status in ('pending', 'processing')
            or (a.status = 'failed' and a.attempts < 3
              and a.next_attempt_at < d.scheduled_at + interval '2 hours'))
      ) then 'processing'
      when exists (
        select 1 from public.patient_reminder_delivery_attempts a
        where a.dispatch_id = d.id and a.status = 'sent'
      ) then 'sent'
      when exists (
        select 1 from public.patient_reminder_delivery_attempts a
        where a.dispatch_id = d.id and a.status = 'failed'
      ) then 'failed'
      else 'expired'
    end,
    updated_at = v_now
  where d.id = v_dispatch_id
    and d.status <> 'cancelled';
end;
$$;

revoke all on function public.endo_claim_due_patient_reminder_deliveries_v2(timestamptz, integer),
  public.endo_finish_patient_reminder_delivery_v2(uuid, text, smallint)
  from public, anon, authenticated, service_role;
grant execute on function public.endo_claim_due_patient_reminder_deliveries_v2(timestamptz, integer),
  public.endo_finish_patient_reminder_delivery_v2(uuid, text, smallint)
  to service_role;

create or replace function public.endo_prune_patient_reminder_history()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted integer;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception 'Service role required.' using errcode = '42501';
  end if;
  delete from public.patient_reminder_dispatches
  where scheduled_at <= now() - interval '90 days';
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.endo_prune_patient_reminder_history()
  from public, anon, authenticated;
grant execute on function public.endo_prune_patient_reminder_history()
  to service_role;

-- Claim history pruning at most once per UTC date.
create table public.patient_reminder_maintenance_state (
  maintenance_key text primary key check (maintenance_key = 'history_prune'),
  last_pruned_utc_date date
);
insert into public.patient_reminder_maintenance_state (maintenance_key)
values ('history_prune');
alter table public.patient_reminder_maintenance_state enable row level security;
revoke all on public.patient_reminder_maintenance_state
  from public, anon, authenticated, service_role;

create or replace function public.endo_claim_patient_reminder_history_prune_slot(p_utc_date date)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_claimed boolean;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception 'Service role required.' using errcode = '42501';
  end if;
  if p_utc_date is null then
    raise exception 'A UTC date is required.' using errcode = '22023';
  end if;
  if p_utc_date is distinct from (pg_catalog.now() at time zone 'UTC')::date then
    raise exception 'The current UTC date is required.' using errcode = '22023';
  end if;
  update public.patient_reminder_maintenance_state
  set last_pruned_utc_date = p_utc_date
  where maintenance_key = 'history_prune'
    and (last_pruned_utc_date is null or last_pruned_utc_date < p_utc_date)
  returning true into v_claimed;
  return coalesce(v_claimed, false);
end;
$$;
revoke all on function public.endo_claim_patient_reminder_history_prune_slot(date)
  from public, anon, authenticated, service_role;
grant execute on function public.endo_claim_patient_reminder_history_prune_slot(date)
  to service_role;
