-- Review-only cleanup. Apply only after the temporary setup function returned
-- the public key and both VAPID Vault entries have been verified in production.
do $$
declare
  v_project_marker text;
  v_key_count integer;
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
      raise exception 'VAPID setup cleanup cannot run on homologation.';
    end if;
  end if;

  select max(decrypted_secret) into v_project_marker
  from vault.decrypted_secrets
  where name = 'endo_production_project_id';
  if v_project_marker is distinct from 'trlwhngxqfgksiponpzk' then
    raise exception 'VAPID setup cleanup requires the verified production project marker.';
  end if;
  if to_regprocedure('public.endo_store_reminder_vapid_keys(text,text)') is null then
    raise exception 'Temporary VAPID storage RPC does not exist.';
  end if;
  if to_regprocedure('public.endo_reminder_vapid_credentials()') is null
     or to_regprocedure('public.endo_reminder_dispatch_token()') is null then
    raise exception 'Production reminder credential RPCs must remain available.';
  end if;

  select count(*) into v_key_count
  from vault.decrypted_secrets
  where name in (
    'endo_reminder_vapid_public_key',
    'endo_reminder_vapid_private_key'
  );
  if v_key_count <> 2 then
    raise exception 'Both VAPID Vault entries must exist before cleanup.';
  end if;
end;
$$;

drop function public.endo_store_reminder_vapid_keys(text, text);
