do $$
begin
  if coalesce(public.endo_homologation_info()->>'project_id', '')
       <> 'ctcsolobseerqnddahun'
     or coalesce(public.endo_homologation_info()->>'environment', '')
       <> 'homologation'
     or coalesce((public.endo_homologation_info()->>'synthetic_only')::boolean, false)
       is not true then
    raise exception 'Patient reminder maintenance is restricted to synthetic homologation.';
  end if;
end;
$$;

create table public.patient_reminder_maintenance_state (
  maintenance_key text primary key
    check (maintenance_key = 'history_prune'),
  last_pruned_utc_date date
);

insert into public.patient_reminder_maintenance_state (maintenance_key)
values ('history_prune');

alter table public.patient_reminder_maintenance_state enable row level security;
revoke all on public.patient_reminder_maintenance_state
  from public, anon, authenticated, service_role;

create or replace function public.endo_claim_patient_reminder_history_prune_slot(
  p_utc_date date
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claimed boolean;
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
