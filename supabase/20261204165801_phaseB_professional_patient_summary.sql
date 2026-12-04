-- Phase B: audited, aggregate-only summaries for the professional patient list.
-- Apply after Phase 8 privacy logs and Phase 7 calculator audit scopes.

do $$
declare item record;
begin
  for item in
    select conname
    from pg_catalog.pg_constraint
    where conrelid = 'public.patient_access_logs'::regclass
      and contype = 'c'
      and pg_catalog.pg_get_constraintdef(oid) like '%scopes <@%'
  loop
    execute pg_catalog.format(
      'alter table public.patient_access_logs drop constraint %I', item.conname
    );
  end loop;
end;
$$;

alter table public.patient_access_logs
  add constraint patient_access_logs_scopes_allowed
  check (scopes <@ array[
    'profile','measurements','habits','clinical','calculators','summary'
  ]::text[]);

-- Summary events have their own scope and daily key; they do not participate in
-- the five-minute grouping used by detailed patient reads.
create unique index if not exists patient_access_logs_summary_daily_unique
  on public.patient_access_logs (
    doctor_id,
    patient_id,
    ((accessed_at at time zone 'America/Sao_Paulo')::date)
  )
  where scopes = array['summary']::text[];

create or replace function endo_private.record_patient_access(
  p_patient_id uuid,
  p_access_request_id uuid,
  p_scope text
)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  existing_id uuid;
begin
  if actor is null then
    raise insufficient_privilege using message = 'Authentication required';
  end if;
  if p_patient_id is null or p_access_request_id is null
    or p_scope is null
    or p_scope not in (
      'profile','measurements','habits','clinical','calculators','summary'
    ) then
    raise exception 'Invalid access event' using errcode = '22023';
  end if;
  if actor = p_patient_id then return; end if;
  if not endo_private.can_read_patient(p_patient_id) then
    raise insufficient_privilege using message = 'Patient authorization required';
  end if;

  if p_scope = 'summary' then
    if not exists (
      select 1 from public.doctor_profiles d where d.user_id = actor
    ) then
      raise insufficient_privilege using message = 'Professional profile required';
    end if;
    insert into public.patient_access_logs
      (patient_id, doctor_id, professional_name, profession, council,
        registration, registration_state, access_request_id, scopes)
    select p_patient_id, actor, d.professional_name, d.profession, d.council,
      d.crm, d.crm_state, p_access_request_id, array['summary']::text[]
    from public.doctor_profiles d
    where d.user_id = actor
    on conflict (
      doctor_id,
      patient_id,
      ((accessed_at at time zone 'America/Sao_Paulo')::date)
    ) where (scopes = array['summary']::text[]) do nothing;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      p_patient_id::text || ':' || actor::text || ':' || p_access_request_id::text,
      0
    )
  );
  select l.id into existing_id
    from public.patient_access_logs l
    where l.patient_id = p_patient_id and l.doctor_id = actor
      and l.access_request_id = p_access_request_id
      and l.accessed_at >= now() - interval '5 minutes'
    order by l.accessed_at desc, l.id desc
    limit 1
    for update;
  if existing_id is not null then
    update public.patient_access_logs l
      set scopes = (
        select array_agg(scope order by scope)
        from (
          select distinct unnest(l.scopes || array[p_scope]) as scope
        ) scopes
      )
      where l.id = existing_id;
    return;
  end if;

  insert into public.patient_access_logs
    (patient_id, doctor_id, professional_name, profession, council,
      registration, registration_state, access_request_id, scopes)
  select p_patient_id, actor, d.professional_name, d.profession, d.council,
    d.crm, d.crm_state, p_access_request_id, array[p_scope]
  from public.doctor_profiles d where d.user_id = actor;
end;
$$;

create or replace function public.endo_my_patients_summary()
returns table (
  patient_id uuid,
  full_name text,
  granted_at timestamptz,
  expires_at timestamptz,
  summary jsonb
)
language plpgsql volatile security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  patient_row record;
  brazil_today date := (now() at time zone 'America/Sao_Paulo')::date;
  window_start date := (now() at time zone 'America/Sao_Paulo')::date - 29;
  last_record_date date;
  records_last_30_days integer;
  weight_first_date date;
  weight_first_value numeric;
  weight_last_date date;
  weight_last_value numeric;
  waist_first_date date;
  waist_first_value numeric;
  waist_last_date date;
  waist_last_value numeric;
begin
  if actor is null then
    raise insufficient_privilege using message = 'Authentication required';
  end if;
  if not exists (
    select 1 from public.doctor_profiles d where d.user_id = actor
  ) then
    raise insufficient_privilege using message = 'Professional profile required';
  end if;

  for patient_row in
    select s.patient_id, coalesce(p.full_name, 'Paciente') as patient_name,
      s.granted_at, s.expires_at
    from public.patient_shares s
    join public.profiles p on p.id = s.patient_id
    where s.doctor_id = actor
      and s.revoked_at is null
      and (s.expires_at is null or s.expires_at > now())
    order by p.full_name, s.patient_id
  loop
    perform endo_private.record_patient_access(
      patient_row.patient_id, pg_catalog.gen_random_uuid(), 'summary'
    );

    select
      (select pg_catalog.max(e.entry_date)
        from public.metabolic_entries e
        where e.user_id = patient_row.patient_id
          and e.entry_date <= brazil_today),
      (select pg_catalog.count(distinct e.entry_date)::integer
        from public.metabolic_entries e
        where e.user_id = patient_row.patient_id
          and e.entry_date between window_start and brazil_today),
      (select e.entry_date from public.metabolic_entries e
        where e.user_id = patient_row.patient_id
          and e.entry_date between window_start and brazil_today
          and e.weight_kg is not null
        order by e.entry_date asc limit 1),
      (select e.weight_kg from public.metabolic_entries e
        where e.user_id = patient_row.patient_id
          and e.entry_date between window_start and brazil_today
          and e.weight_kg is not null
        order by e.entry_date asc limit 1),
      (select e.entry_date from public.metabolic_entries e
        where e.user_id = patient_row.patient_id
          and e.entry_date between window_start and brazil_today
          and e.weight_kg is not null
        order by e.entry_date desc limit 1),
      (select e.weight_kg from public.metabolic_entries e
        where e.user_id = patient_row.patient_id
          and e.entry_date between window_start and brazil_today
          and e.weight_kg is not null
        order by e.entry_date desc limit 1),
      (select e.entry_date from public.metabolic_entries e
        where e.user_id = patient_row.patient_id
          and e.entry_date between window_start and brazil_today
          and e.waist_cm is not null
        order by e.entry_date asc limit 1),
      (select e.waist_cm from public.metabolic_entries e
        where e.user_id = patient_row.patient_id
          and e.entry_date between window_start and brazil_today
          and e.waist_cm is not null
        order by e.entry_date asc limit 1),
      (select e.entry_date from public.metabolic_entries e
        where e.user_id = patient_row.patient_id
          and e.entry_date between window_start and brazil_today
          and e.waist_cm is not null
        order by e.entry_date desc limit 1),
      (select e.waist_cm from public.metabolic_entries e
        where e.user_id = patient_row.patient_id
          and e.entry_date between window_start and brazil_today
          and e.waist_cm is not null
        order by e.entry_date desc limit 1)
    into last_record_date, records_last_30_days,
      weight_first_date, weight_first_value, weight_last_date, weight_last_value,
      waist_first_date, waist_first_value, waist_last_date, waist_last_value;

    patient_id := patient_row.patient_id;
    full_name := patient_row.patient_name;
    granted_at := patient_row.granted_at;
    expires_at := patient_row.expires_at;
    summary := pg_catalog.jsonb_build_object(
      'lastRecordDaysAgo', case when last_record_date is null then null
        else brazil_today - last_record_date end,
      'recordsLast30Days', records_last_30_days,
      'weight', pg_catalog.jsonb_build_object(
        'hasMeasurement', weight_first_date is not null,
        'delta', case when weight_first_date is not null
          and weight_last_date - weight_first_date >= 7
          then weight_last_value - weight_first_value else null end,
        'baselineDate', case when weight_first_date is not null
          and weight_last_date - weight_first_date >= 7
          then weight_first_date else null end
      ),
      'waist', pg_catalog.jsonb_build_object(
        'hasMeasurement', waist_first_date is not null,
        'delta', case when waist_first_date is not null
          and waist_last_date - waist_first_date >= 7
          then waist_last_value - waist_first_value else null end,
        'baselineDate', case when waist_first_date is not null
          and waist_last_date - waist_first_date >= 7
          then waist_first_date else null end
      )
    );
    return next;
  end loop;
end;
$$;

revoke all on function public.endo_my_patients_summary() from public, anon, authenticated;
grant execute on function public.endo_my_patients_summary() to authenticated;
revoke all on function endo_private.record_patient_access(uuid,uuid,text)
  from public, anon, authenticated;
