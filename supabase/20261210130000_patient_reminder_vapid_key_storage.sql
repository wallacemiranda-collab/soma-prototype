-- Review-only production migration. Apply only after the reminder schema and
-- dispatch token are prepared, and after separately authorizing production work.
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
      raise exception 'Production VAPID setup cannot run on homologation.';
    end if;
  end if;

  select max(decrypted_secret) into v_project_marker
  from vault.decrypted_secrets
  where name = 'endo_production_project_id';
  if v_project_marker is distinct from 'trlwhngxqfgksiponpzk' then
    raise exception 'VAPID setup requires the verified production project marker.';
  end if;
  if to_regprocedure('public.endo_reminder_vapid_credentials()') is null
     or to_regprocedure('public.endo_reminder_dispatch_token()') is null then
    raise exception 'Apply the production reminder schema before VAPID setup.';
  end if;
  if not exists (
    select 1 from vault.decrypted_secrets
    where name = 'endo_reminder_dispatch_token'
  ) then
    raise exception 'The dispatch token must be configured before VAPID setup.';
  end if;
  if to_regprocedure('public.endo_store_reminder_vapid_keys(text,text)') is not null
     or exists (
       select 1 from vault.decrypted_secrets
       where name in (
         'endo_reminder_vapid_public_key',
         'endo_reminder_vapid_private_key'
       )
     ) then
    raise exception 'VAPID setup objects or credentials already exist; review production first.';
  end if;
end;
$$;

create function public.endo_store_reminder_vapid_keys(
  p_public text,
  p_private text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_public_bytes bytea;
  v_private_bytes bytea;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception 'Service role required.' using errcode = '42501';
  end if;
  if p_public is null or p_public !~ '^[A-Za-z0-9_-]{87}$' then
    raise exception 'Invalid VAPID public key.' using errcode = '22023';
  end if;
  if p_private is null or p_private !~ '^[A-Za-z0-9_-]{43}$' then
    raise exception 'Invalid VAPID private key.' using errcode = '22023';
  end if;

  begin
    v_public_bytes := decode(translate(p_public || '=', '-_', '+/'), 'base64');
    v_private_bytes := decode(translate(p_private || '=', '-_', '+/'), 'base64');
  exception when others then
    raise exception 'Invalid VAPID key encoding.' using errcode = '22023';
  end;

  if octet_length(v_public_bytes) <> 65 or get_byte(v_public_bytes, 0) <> 4 then
    raise exception 'Invalid VAPID public key.' using errcode = '22023';
  end if;
  if octet_length(v_private_bytes) <> 32 then
    raise exception 'Invalid VAPID private key.' using errcode = '22023';
  end if;
  if exists (
    select 1 from vault.decrypted_secrets
    where name in (
      'endo_reminder_vapid_public_key',
      'endo_reminder_vapid_private_key'
    )
  ) then
    raise exception 'VAPID credentials already exist.' using errcode = '55000';
  end if;

  perform vault.create_secret(
    p_public,
    'endo_reminder_vapid_public_key',
    'Endo+ production reminder VAPID public key'
  );
  perform vault.create_secret(
    p_private,
    'endo_reminder_vapid_private_key',
    'Endo+ production reminder VAPID private key'
  );
end;
$$;

revoke all on function public.endo_store_reminder_vapid_keys(text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.endo_store_reminder_vapid_keys(text, text)
  to service_role;
