# Endo + VAPID production setup

**Review-only runbook.** In Phase A, the production marker and dispatch token were created. The reminder-schema migration stopped at its homologation guard before creating objects. No VAPID keys, Edge Functions, or Cron jobs have been created. All remaining production steps require separate approval.

## Security design

- The temporary `endo-reminder-vapid-setup` Edge Function accepts only signed `POST` requests. It reuses the short-lived dispatch HMAC and reads its token through the existing service-role-only RPC.
- The function generates a P-256 pair with WebCrypto, sends the values only to the service-role-only storage RPC, and returns only the public key.
- The SQL RPC checks the production marker and service-role JWT claim, validates the URL-safe encoding and decoded sizes, refuses to overwrite either Vault secret, and returns `void`.
- The handler emits only generic event names. It does not log request bodies, key material, database errors, or tokens.
- The private key is not placed in source files, environment variables, terminal output, SQL literals, or chat. Test keys are ephemeral fixtures only.
- Shared Edge Function code lives in `supabase/functions/_shared/`; no project-wide `supabase/config.toml` is added. Publish each function through the Supabase connector with `verify_jwt=false` for that function only, and include every referenced file from `supabase/functions/_shared/`. The handlers enforce HMAC themselves.

## Files under review

- `supabase/20261208181621_patient_reminders_production.sql`: fresh reminder schema and service-role RPCs.
- `supabase/20261210130000_patient_reminder_vapid_key_storage.sql`: guarded one-time Vault storage RPC.
- `supabase/20261210140000_patient_reminder_vapid_setup_cleanup.sql`: production-guarded removal of the temporary write RPC.
- `supabase/functions/_shared/dispatch-hmac.mjs`: shared timestamp and HMAC verification.
- `supabase/functions/endo-reminder-vapid-setup/`: temporary key-generation function.
- `supabase/functions/endo-reminder-dispatch-v2/`: reminder dispatcher.
- `tests/reminderVapidSetup.test.js` and `tests/database/reminder-vapid-setup.test.js`: handler and database tests.
- `supabase/REMINDER_DISPATCH_HMAC.md`: reference format for the future Cron signature.

## Future sequence, only after separate authorizations

1. **Completed in Phase A:** confirm the target is production (`trlwhngxqfgksiponpzk`) and inspect Vault and function state read-only. The latest production check reported no reminder objects and two expected Vault entries: the production marker and dispatch token.
2. **Completed in Phase A. Do not recreate either secret.** Verify only that the two names exist, using `vault.secrets` so no decrypted values are read. If the count is not `2`, stop and report; do not create replacement secrets.

   ```sql
   select count(*) as expected_secrets
   from vault.secrets
   where name in ('endo_production_project_id', 'endo_reminder_dispatch_token');
   ```

3. Apply `supabase/20261208181621_patient_reminders_production.sql` manually in the verified production project. Confirm the migration's preconditions and the existing `profiles` table first.
4. Apply `supabase/20261210130000_patient_reminder_vapid_key_storage.sql` manually. It independently checks the production marker and refuses homologation, an existing storage RPC, or existing VAPID keys.
5. In the Supabase connector, confirm the target is `trlwhngxqfgksiponpzk` and publish only `endo-reminder-vapid-setup` with `verify_jwt=false`. Include `index.ts`, `setup.mjs`, `deno.json`, and `supabase/functions/_shared/dispatch-hmac.mjs` in the deployment bundle. Do not create `supabase/config.toml`; the setting must apply only to this function. Stop if the connector cannot include the shared module or cannot show the exact target and function setting.

6. Before the signed request, confirm `pg_net` is enabled in production; the latest production check reported it absent. If it is still absent, enabling the extension is a separate production action requiring approval. Enable it through the Supabase Dashboard's database extensions, verify it is available, and stop if that cannot be confirmed. Do not create any Cron job for setup. Then make exactly one signed `POST` via `pg_net`, with a timestamp in minutes and the HMAC computed inside SQL from the existing Vault token. Do not put the token in SQL text, command arguments, a header, or chat. The request queue temporarily holds the short-lived signature header until delivery; run this only with appropriately restricted direct database access.

   ```sql
   with dispatch_auth as materialized (
     select
       floor(extract(epoch from date_trunc('minute', statement_timestamp())) / 60)::bigint::text as ts,
       (select decrypted_secret from vault.decrypted_secrets
        where name = 'endo_reminder_dispatch_token') as secret
   )
   select net.http_post(
     url := 'https://trlwhngxqfgksiponpzk.supabase.co/functions/v1/endo-reminder-vapid-setup',
     headers := jsonb_build_object(
       'content-type', 'application/json',
       'x-endo-dispatch-ts', dispatch_auth.ts,
       'x-endo-dispatch-sig', encode(
         extensions.hmac(
           convert_to('endo-reminder-dispatch-v2:' || dispatch_auth.ts, 'UTF8'),
           convert_to(dispatch_auth.secret, 'UTF8'),
           'sha256'
         ),
         'hex'
       )
     ),
     body := '{}'::jsonb
   ) as request_id
   from dispatch_auth
   where dispatch_auth.secret is not null;
   ```

7. After the request completes, read only the HTTP status and public key from its response row. Substitute the returned request ID; do not inspect request headers or the request queue.

   ```sql
   select status_code, (content::jsonb ->> 'publicKey') as public_key
   from net._http_response
   where id = <request_id>;
   ```

   Expect status `200` and a public key. The response contains no private key. Verify that both Vault names exist without selecting their values:

   ```sql
   select count(*) as configured_keys
   from vault.secrets
   where name in ('endo_reminder_vapid_public_key', 'endo_reminder_vapid_private_key');
   ```

   Expect `2`. `pg_net` retains response bodies for a limited period; this response body contains only the public key.

   If the response is missing, malformed, or its status is not `200`, do not invoke key generation again. First check only the count of the two Vault names. If both exist, recover only the public key with this query; never select the private-key row:

   ```sql
   select decrypted_secret as public_key
   from vault.decrypted_secrets
   where name = 'endo_reminder_vapid_public_key';
   ```

   If both keys are not present, stop and report the result for review. Do not retry the setup request.

8. After verifying the two Vault entries and recovering/recording only the public key, remove the temporary function and the write RPC in a separately approved cleanup step. Delete `endo-reminder-vapid-setup` through the Supabase connector. Then queue one unsigned `POST` to its former URL with `pg_net`; wait for the response and inspect only its ID and status. Expect `404`, confirming the function is gone. If the response differs, stop. After the `404`, apply `supabase/20261210140000_patient_reminder_vapid_setup_cleanup.sql`, which drops `public.endo_store_reminder_vapid_keys(text,text)` only when the production marker and both Vault entries are present. Keep both VAPID secrets and the read-only credential RPC used by the dispatcher. Confirm the cleanup migration succeeded before proceeding. This cleanup must finish before the Cron in step 11 is created.

   ```sql
   select net.http_post(
     url := 'https://trlwhngxqfgksiponpzk.supabase.co/functions/v1/endo-reminder-vapid-setup',
     headers := jsonb_build_object('content-type', 'application/json'),
     body := '{}'::jsonb
   ) as deleted_setup_request_id;

   select id, status_code
   from net._http_response
   where id = <deleted_setup_request_id>;
   ```

9. Only after cleanup, use the Supabase connector to publish `endo-reminder-dispatch-v2` with `verify_jwt=false` for this function only. Include its function files and `supabase/functions/_shared/dispatch-hmac.mjs`; confirm the exact production target and setting before publishing.
10. Verify the dispatcher without credentials through `pg_net`. Queue a `GET` (expected `405`) with `net.http_get`, and an unsigned `POST` (expected `401`) with `net.http_post`. Record the request IDs, wait for completion, and inspect only the corresponding rows in `net._http_response` for `id` and `status_code`; do not inspect request headers or queues. No authorization or HMAC headers belong on these test requests.

   ```sql
   select net.http_get(
     url := 'https://trlwhngxqfgksiponpzk.supabase.co/functions/v1/endo-reminder-dispatch-v2'
   ) as get_request_id;

   select net.http_post(
     url := 'https://trlwhngxqfgksiponpzk.supabase.co/functions/v1/endo-reminder-dispatch-v2',
     headers := jsonb_build_object('content-type', 'application/json'),
     body := '{}'::jsonb
   ) as unsigned_post_request_id;

   select id, status_code
   from net._http_response
   where id in (<get_request_id>, <unsigned_post_request_id>);
   ```

   Expect `405` for GET and `401` for unsigned POST. The request functions are asynchronous; wait until both response rows exist before treating the test as complete. If either result differs, stop.
11. Before scheduling, confirm `pg_cron` is enabled in production; the latest production check reported it absent. If it is still absent, enabling it is a separate production action requiring approval. Enable it through the Supabase Dashboard's Cron integration, verify it is available, and stop if that cannot be confirmed. Only then separately authorize a Cron job every minute using the HMAC SQL pattern in `supabase/REMINDER_DISPATCH_HMAC.md`, with the production URL. Inspect the first responses; with reminders disabled and no due schedules they should be `200` with `claimed: 0`.
12. Only in a later, separately approved release step, add the public key as `VITE_REMINDER_VAPID_PUBLIC_KEY` in Vercel Production. Keep `VITE_REMINDERS_PRODUCTION_ENABLED` absent/false; setting it to `true` is a separate patient-facing activation and requires separate authorization.

## Important `pg_net` constraint

`pg_net` supports asynchronous GET and POST requests. It stores queued request headers and deletes them after sending; direct database roles may be able to read those headers. The HMAC signature on the one-time setup request is short-lived and is not the Vault token, but it is still a temporary bearer value. Keep setup one-shot and immediate. The dispatch token itself must never appear in request headers or be selected into output. Do not inspect request queues. See the [Supabase `pg_net` guide](https://supabase.com/docs/guides/database/extensions/pg_net) and [credential exposure note](https://supabase.com/kb/troubleshooting/database-roles-can-read-request-headers-queued-by-pg_net-ad6357).

## Official implementation references

- [Shared Edge Function code](https://supabase.com/docs/guides/functions/development-tips)
- [Supabase Edge Function deployment](https://supabase.com/docs/guides/functions/deploy)
- [Supabase Vault](https://supabase.com/docs/guides/database/vault)
- [`pg_net` extension](https://supabase.com/docs/guides/database/extensions/pg_net)
- [Supabase Cron installation (`pg_cron`)](https://supabase.com/docs/guides/cron/install)
