-- Read-only catalog and privilege checks for the Phase B patient-list summary.
do $$
declare
  summary_function oid;
  function_definition text;
  scope_constraint text;
begin
  select p.oid, pg_catalog.pg_get_functiondef(p.oid)
    into summary_function, function_definition
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'endo_my_patients_summary'
    and p.pronargs = 0;
  if summary_function is null then
    raise exception 'Professional summary RPC is missing';
  end if;
  if not (select p.prosecdef from pg_catalog.pg_proc p where p.oid = summary_function)
    or not (select p.provolatile = 'v' from pg_catalog.pg_proc p where p.oid = summary_function)
    or not (select coalesce(p.proconfig, array[]::text[]) @> array['search_path=""']::text[]
      from pg_catalog.pg_proc p where p.oid = summary_function) then
    raise exception 'Summary RPC must be volatile SECURITY DEFINER with an empty search_path';
  end if;
  if not has_function_privilege('authenticated', summary_function, 'EXECUTE')
    or has_function_privilege('anon', summary_function, 'EXECUTE') then
    raise exception 'Summary RPC execute privileges are not restricted to authenticated users';
  end if;
  if has_table_privilege('authenticated', 'public.patient_access_logs', 'INSERT') then
    raise exception 'Authenticated users can insert access log rows directly';
  end if;

  select pg_catalog.pg_get_constraintdef(c.oid)
    into scope_constraint
  from pg_catalog.pg_constraint c
  where c.conrelid = 'public.patient_access_logs'::regclass
    and c.conname = 'patient_access_logs_scopes_allowed';
  if scope_constraint is null or scope_constraint not like '%summary%'
    or scope_constraint not like '%calculators%' then
    raise exception 'Access scope constraint does not preserve calculator and summary scopes';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_index i
    where i.indexrelid = 'public.patient_access_logs_summary_daily_unique'::regclass
      and i.indisunique and i.indisvalid
      and pg_catalog.pg_get_expr(i.indpred, i.indrelid) like '%summary%'
      and pg_catalog.pg_get_indexdef(i.indexrelid) like '%America/Sao_Paulo%'
  ) then
    raise exception 'Daily Brazil-time summary deduplication index is missing';
  end if;
  if function_definition not like '%''summary''%'
    or function_definition not like '%patient_shares%'
    or function_definition not like '%metabolic_entries%'
    or function_definition not like '%doctor_profiles%'
    or function_definition not like '%Professional profile required%' then
    raise exception 'Summary RPC is missing authorization, audit, or aggregate reads';
  end if;
end;
$$;

select 'Phase B professional patient summary verification passed' as result;
