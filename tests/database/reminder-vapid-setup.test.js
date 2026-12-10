import test from 'node:test'
import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'
import { readFile } from 'node:fs/promises'

const migration = await readFile(
  new URL('../../supabase/20261210130000_patient_reminder_vapid_key_storage.sql', import.meta.url),
  'utf8',
)
const cleanupMigration = await readFile(
  new URL('../../supabase/20261210140000_patient_reminder_vapid_setup_cleanup.sql', import.meta.url),
  'utf8',
)

async function createDatabase(projectId = 'trlwhngxqfgksiponpzk') {
  const db = new PGlite()
  const marker = JSON.stringify({ project_id: projectId })
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create schema vault;
    create function auth.jwt() returns jsonb language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create function auth.role() returns text language sql stable as
      $$ select auth.jwt()->>'role' $$;
    create table vault.decrypted_secrets (
      name text primary key,
      decrypted_secret text not null
    );
    insert into vault.decrypted_secrets (name, decrypted_secret)
    values
      ('endo_production_project_id', '${projectId}'),
      ('endo_reminder_dispatch_token', 'test-token-not-a-production-secret');
    create function vault.create_secret(new_secret text, new_name text, new_description text)
    returns uuid language plpgsql as $$
    begin
      insert into vault.decrypted_secrets (name, decrypted_secret)
      values (new_name, new_secret);
      return '00000000-0000-4000-8000-000000000001'::uuid;
    end;
    $$;
    create function public.endo_homologation_info() returns jsonb
      language sql immutable as $$ select '${marker}'::jsonb $$;
    create function public.endo_reminder_dispatch_token() returns text
      language sql security definer as $$ select 'test-token-not-a-production-secret'::text $$;
    create function public.endo_reminder_vapid_credentials() returns jsonb
      language sql security definer as $$ select '{}'::jsonb $$;
    grant usage on schema auth to anon, authenticated, service_role;
  `)
  return db
}

function base64Url(bytes) {
  return Buffer.from(bytes).toString('base64url')
}

function testKeys() {
  const publicBytes = new Uint8Array(65)
  publicBytes[0] = 4
  publicBytes.fill(7, 1)
  const privateBytes = new Uint8Array(32).fill(9)
  return {
    publicKey: base64Url(publicBytes),
    privateKey: base64Url(privateBytes),
  }
}

async function applyMigration(db) {
  await db.exec(migration)
  await db.exec('set role service_role')
}

async function setJwtRole(db, role) {
  await db.query('select set_config($1, $2, false)', [
    'request.jwt.claims',
    JSON.stringify({ role }),
  ])
}

test('VAPID storage migration rejects homologation', async () => {
  const db = await createDatabase('ctcsolobseerqnddahun')
  try {
    await assert.rejects(applyMigration(db), /cannot run on homologation/)
    const result = await db.query(
      "select to_regprocedure('public.endo_store_reminder_vapid_keys(text,text)') as fn",
    )
    assert.equal(result.rows[0].fn, null)
  } finally {
    await db.close()
  }
})

test('VAPID migrations pass production guards without homologation info', async () => {
  const db = await createDatabase()
  try {
    await db.exec('drop function public.endo_homologation_info()')
    await applyMigration(db)
    await db.exec('reset role')
    await db.exec(`
      insert into vault.decrypted_secrets (name, decrypted_secret)
      values
        ('endo_reminder_vapid_public_key', 'public-fixture'),
        ('endo_reminder_vapid_private_key', 'private-fixture');
    `)

    await db.exec(cleanupMigration)
    const result = await db.query(`
      select
        to_regprocedure('public.endo_store_reminder_vapid_keys(text,text)') as write_rpc,
        (select count(*) from vault.decrypted_secrets
         where name in ('endo_reminder_vapid_public_key', 'endo_reminder_vapid_private_key')) as key_count
    `)
    assert.equal(result.rows[0].write_rpc, null)
    assert.equal(result.rows[0].key_count, 2)
  } finally {
    await db.close()
  }
})

test('VAPID storage migration limits execution and validates JWT role', async () => {
  const db = await createDatabase()
  try {
    await applyMigration(db)
    const privileges = await db.query(`
      select
        has_function_privilege('service_role',
          'public.endo_store_reminder_vapid_keys(text,text)', 'execute') as service_can_store,
        has_function_privilege('authenticated',
          'public.endo_store_reminder_vapid_keys(text,text)', 'execute') as patient_cannot_store,
        has_function_privilege('anon',
          'public.endo_store_reminder_vapid_keys(text,text)', 'execute') as anon_cannot_store
    `)
    assert.deepEqual(privileges.rows[0], {
      service_can_store: true,
      patient_cannot_store: false,
      anon_cannot_store: false,
    })

    await setJwtRole(db, 'authenticated')
    const { publicKey, privateKey } = testKeys()
    await assert.rejects(
      db.query('select public.endo_store_reminder_vapid_keys($1, $2)', [publicKey, privateKey]),
      /Service role required/,
    )
  } finally {
    await db.close()
  }
})

test('VAPID storage validates encoded key sizes, stores once, and returns no secret', async () => {
  const db = await createDatabase()
  try {
    await applyMigration(db)
    await setJwtRole(db, 'service_role')
    const { publicKey, privateKey } = testKeys()

    await assert.rejects(
      db.query('select public.endo_store_reminder_vapid_keys($1, $2)', ['bad', privateKey]),
      /Invalid VAPID public key/,
    )
    await assert.rejects(
      db.query('select public.endo_store_reminder_vapid_keys($1, $2)', [publicKey, 'bad']),
      /Invalid VAPID private key/,
    )

    const result = await db.query(
      'select public.endo_store_reminder_vapid_keys($1, $2)',
      [publicKey, privateKey],
    )
    assert.equal(result.rows[0].endo_store_reminder_vapid_keys, '')

    await db.exec('reset role')
    const stored = await db.query(`
      select name, decrypted_secret
      from vault.decrypted_secrets
      where name in ('endo_reminder_vapid_public_key', 'endo_reminder_vapid_private_key')
      order by name
    `)
    assert.deepEqual(stored.rows, [
      { name: 'endo_reminder_vapid_private_key', decrypted_secret: privateKey },
      { name: 'endo_reminder_vapid_public_key', decrypted_secret: publicKey },
    ])
    await db.exec('set role service_role')
    await assert.rejects(
      db.query('select public.endo_store_reminder_vapid_keys($1, $2)', [publicKey, privateKey]),
      /already exist/,
    )
  } finally {
    await db.close()
  }
})

test('VAPID setup cleanup requires the exact production marker', async () => {
  const db = await createDatabase('other-project')
  try {
    await db.exec(`
      create function public.endo_store_reminder_vapid_keys(text, text)
      returns void language plpgsql as $$ begin return; end; $$;
    `)
    await assert.rejects(db.exec(cleanupMigration), /verified production project marker/)
  } finally {
    await db.close()
  }
})

test('VAPID setup cleanup drops only the temporary write RPC and preserves both keys', async () => {
  const db = await createDatabase()
  try {
    await applyMigration(db)
    await db.exec('reset role')
    await db.exec(`
      insert into vault.decrypted_secrets (name, decrypted_secret)
      values
        ('endo_reminder_vapid_public_key', 'public-fixture'),
        ('endo_reminder_vapid_private_key', 'private-fixture');
    `)

    await db.exec(cleanupMigration)
    const result = await db.query(`
      select
        to_regprocedure('public.endo_store_reminder_vapid_keys(text,text)') as write_rpc,
        to_regprocedure('public.endo_reminder_vapid_credentials()') as read_rpc,
        (select count(*) from vault.decrypted_secrets
         where name in ('endo_reminder_vapid_public_key', 'endo_reminder_vapid_private_key')) as key_count
    `)
    assert.equal(result.rows[0].write_rpc, null)
    assert.notEqual(result.rows[0].read_rpc, null)
    assert.equal(result.rows[0].key_count, 2)
  } finally {
    await db.close()
  }
})
