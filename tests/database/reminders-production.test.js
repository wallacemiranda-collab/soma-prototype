import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'

const migration = await readFile(
  new URL('../../supabase/20261208181621_patient_reminders_production.sql', import.meta.url),
  'utf8',
)

async function createDatabase(projectId, projectMarker = projectId) {
  const db = new PGlite({ extensions: { pgcrypto } })
  const marker = JSON.stringify({
    project_id: projectId,
    environment: projectId === 'ctcsolobseerqnddahun' ? 'homologation' : 'production',
    synthetic_only: projectId === 'ctcsolobseerqnddahun',
  })
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create schema vault;
    create schema extensions;
    create extension pgcrypto with schema extensions;
    create table auth.users (id uuid primary key, email text not null);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create function auth.role() returns text language sql stable as
      $$ select auth.jwt()->>'role' $$;
    grant usage on schema auth to anon, authenticated, service_role;
    create table public.profiles (
      id uuid primary key references auth.users(id) on delete cascade
    );
    create function public.endo_homologation_info() returns jsonb
      language sql immutable as $$ select '${marker}'::jsonb $$;
    create table vault.decrypted_secrets (
      name text primary key,
      decrypted_secret text not null
    );
    insert into vault.decrypted_secrets (name, decrypted_secret)
    values ('endo_production_project_id', '${projectMarker}');
  `)
  return db
}

test('production reminder migration rejects the homologation project', async () => {
  const db = await createDatabase('ctcsolobseerqnddahun')
  try {
    await assert.rejects(db.exec(migration), /cannot run on homologation/)
    assert.equal(
      (await db.query("select to_regclass('public.patient_reminder_schedules') as name")).rows[0].name,
      null,
    )
  } finally {
    await db.close()
  }
})

test('production reminder migration requires the exact Vault project marker', async () => {
  const db = await createDatabase('unrelated-project', 'not-production')
  try {
    await assert.rejects(
      db.exec(migration),
      /requires the verified production project marker/,
    )
  } finally {
    await db.close()
  }
})

test('production reminder migration passes its guard without homologation info', async () => {
  const db = await createDatabase('trlwhngxqfgksiponpzk')
  try {
    await db.exec('drop function public.endo_homologation_info()')
    await db.exec(`begin;\n${migration}\ncommit;`)
    assert.equal(
      (await db.query("select to_regclass('public.patient_reminder_schedules') as name")).rows[0].name,
      'patient_reminder_schedules',
    )
  } finally {
    await db.close()
  }
})

test('production reminder migration refuses a partial reminder schema', async () => {
  const db = await createDatabase('trlwhngxqfgksiponpzk')
  try {
    await db.exec(`
      create function public.endo_clear_patient_reminder_subscriptions()
      returns trigger language plpgsql as $$ begin return new; end $$;
    `)
    await assert.rejects(db.exec(migration), /Reminder objects already exist/)
    assert.equal(
      (await db.query("select to_regclass('public.patient_reminder_schedules') as name")).rows[0].name,
      null,
    )
  } finally {
    await db.close()
  }
})

test('production reminder migration creates a clean schema with least-privilege access', async () => {
  const db = await createDatabase('trlwhngxqfgksiponpzk')
  try {
    await db.exec(`begin;\n${migration}\ncommit;`)

    const tables = await db.query(`
      select
        to_regclass('public.patient_reminder_schedules') is not null as schedules,
        to_regclass('public.patient_reminder_push_subscriptions') is not null as devices,
        to_regclass('public.patient_reminder_dispatches') is not null as dispatches,
        to_regclass('public.patient_reminder_delivery_attempts') is not null as attempts,
        to_regclass('public.patient_reminder_maintenance_state') is not null as maintenance,
        to_regclass('public.patient_reminder_preferences') is null as no_legacy_table
    `)
    assert.deepEqual(tables.rows[0], {
      schedules: true,
      devices: true,
      dispatches: true,
      attempts: true,
      maintenance: true,
      no_legacy_table: true,
    })

    const permissions = await db.query(`
      select
        has_function_privilege(
          'service_role',
          'public.endo_reminder_vapid_credentials()',
          'execute'
        ) as service_can_read_vapid,
        has_function_privilege(
          'authenticated',
          'public.endo_reminder_vapid_credentials()',
          'execute'
        ) as patient_cannot_read_vapid,
        has_function_privilege(
          'authenticated',
          'public.endo_save_patient_reminder_schedule_v2(jsonb,boolean,text)',
          'execute'
        ) as patient_can_save_own_schedule,
        has_function_privilege(
          'authenticated',
          'public.endo_claim_due_patient_reminder_deliveries_v2(timestamptz,integer)',
          'execute'
        ) as patient_cannot_claim_dispatches
    `)
    assert.deepEqual(permissions.rows[0], {
      service_can_read_vapid: true,
      patient_cannot_read_vapid: false,
      patient_can_save_own_schedule: true,
      patient_cannot_claim_dispatches: false,
    })

    const policies = await db.query(`
      select tablename, cmd, qual
      from pg_policies
      where schemaname = 'public'
        and tablename in (
          'patient_reminder_schedules',
          'patient_reminder_push_subscriptions',
          'patient_reminder_dispatches',
          'patient_reminder_delivery_attempts'
        )
      order by tablename
    `)
    assert.equal(policies.rows.length, 3)
    assert.ok(policies.rows.every((policy) => policy.cmd === 'SELECT'))
    assert.ok(policies.rows.every((policy) => policy.qual.includes('auth.uid')))

    const patient = '00000000-0000-4000-8000-000000000001'
    const dispatch = '10000000-0000-4000-8000-000000000001'
    const device = '20000000-0000-4000-8000-000000000001'
    await db.query(
      'insert into auth.users (id, email) values ($1, $2)',
      [patient, 'patient@example.com'],
    )
    await db.query('insert into public.profiles (id) values ($1)', [patient])
    await db.query(
      `insert into public.patient_reminder_schedules
        (patient_id, consent_version, consented_at)
       values ($1, 'endo-reminders-v1', now())`,
      [patient],
    )
    await db.query(
      `insert into public.patient_reminder_push_subscriptions
        (id, patient_id, endpoint, p256dh, auth_secret, consent_version)
       values ($1, $2, 'https://fcm.googleapis.com/test', $3, $4, 'endo-reminder-push-v1')`,
      [device, patient, 'A'.repeat(64), 'B'.repeat(24)],
    )
    await db.query(
      `insert into public.patient_reminder_dispatches
        (id, patient_id, local_date, scheduled_at)
       values ($1, $2, current_date, now())`,
      [dispatch, patient],
    )
    await db.query(
      `insert into public.patient_reminder_delivery_attempts
        (dispatch_id, subscription_id)
       values ($1, $2)`,
      [dispatch, device],
    )
    await db.query('delete from auth.users where id = $1', [patient])

    const remaining = await db.query(`
      select
        (select count(*) from public.patient_reminder_schedules) as schedules,
        (select count(*) from public.patient_reminder_push_subscriptions) as devices,
        (select count(*) from public.patient_reminder_dispatches) as dispatches,
        (select count(*) from public.patient_reminder_delivery_attempts) as attempts
    `)
    assert.deepEqual(remaining.rows[0], {
      schedules: 0,
      devices: 0,
      dispatches: 0,
      attempts: 0,
    })
  } finally {
    await db.close()
  }
})

test('production dispatcher requires enabled schedules and current patient consent', async () => {
  const db = await createDatabase('trlwhngxqfgksiponpzk')
  try {
    await db.exec(migration)

    const patient = '00000000-0000-4000-8000-000000000011'
    const noConsentPatient = '00000000-0000-4000-8000-000000000012'
    const revokedPatient = '00000000-0000-4000-8000-000000000013'
    const disabledPatient = '00000000-0000-4000-8000-000000000014'
    await db.query(
      `insert into auth.users (id, email) values
        ($1, 'patient@example.invalid'),
        ($2, 'no-consent@example.invalid'),
        ($3, 'revoked@example.invalid'),
        ($4, 'disabled@example.invalid')`,
      [patient, noConsentPatient, revokedPatient, disabledPatient],
    )
    await db.query(
      'insert into public.profiles (id) values ($1), ($2), ($3), ($4)',
      [patient, noConsentPatient, revokedPatient, disabledPatient],
    )
    await db.query(
      `insert into public.patient_reminder_schedules
        (patient_id, enabled, reminder_time, time_zone, consent_version,
          consented_at, consent_revoked_at)
       values
        ($1, true, '17:25', 'America/Sao_Paulo', 'endo-reminders-v1', now(), null),
        ($2, false, '17:25', 'America/Sao_Paulo', null, null, null),
        ($3, false, '17:25', 'America/Sao_Paulo', 'endo-reminders-v1', now(), now()),
        ($4, false, '17:25', 'America/Sao_Paulo', 'endo-reminders-v1', now(), null)`,
      [patient, noConsentPatient, revokedPatient, disabledPatient],
    )
    await db.query(
      `insert into public.patient_reminder_push_subscriptions
        (patient_id, endpoint, p256dh, auth_secret, consent_version)
       values
        ($1, 'https://fcm.googleapis.com/active-test', $5, $6, 'endo-reminder-push-v1'),
        ($2, 'https://fcm.googleapis.com/no-consent-test', $5, $6, 'endo-reminder-push-v1'),
        ($3, 'https://fcm.googleapis.com/revoked-test', $5, $6, 'endo-reminder-push-v1'),
        ($4, 'https://fcm.googleapis.com/disabled-test', $5, $6, 'endo-reminder-push-v1')`,
      [
        patient,
        noConsentPatient,
        revokedPatient,
        disabledPatient,
        'A'.repeat(64),
        'B'.repeat(24),
      ],
    )
    await db.query(
      "select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false)",
    )

    const claimed = await db.query(
      `select * from public.endo_claim_due_patient_reminder_deliveries_v2(
        $1::timestamptz, 10
      )`,
      ['2030-12-08T20:26:00Z'],
    )

    assert.equal(claimed.rows.length, 1)
    assert.equal(claimed.rows[0].endpoint, 'https://fcm.googleapis.com/active-test')
    assert.equal(
      claimed.rows[0].scheduled_at.toISOString(),
      '2030-12-08T20:25:00.000Z',
    )
  } finally {
    await db.close()
  }
})

test('authenticated patients can manage only their own consented reminder data', async () => {
  const db = await createDatabase('trlwhngxqfgksiponpzk')
  try {
    await db.exec(migration)
    const patientA = '00000000-0000-4000-8000-000000000021'
    const patientB = '00000000-0000-4000-8000-000000000022'
    await db.query(
      `insert into auth.users (id, email) values ($1, 'a@example.test'), ($2, 'b@example.test')`,
      [patientA, patientB],
    )
    await db.query(
      'insert into public.profiles (id) values ($1), ($2)',
      [patientA, patientB],
    )

    async function authenticate(patientId) {
      await db.query('set role authenticated')
      await db.query(
        `select
          set_config('request.jwt.claim.sub', $1, false),
          set_config('request.jwt.claims', '{"role":"authenticated"}', false)`,
        [patientId],
      )
    }

    const schedule = JSON.stringify({
      frequency: 'daily',
      reminderTime: '20:00',
      timeZone: 'UTC',
      quiet: { enabled: false, start: '22:00', end: '07:00' },
    })
    const saveSchedule = (accepted, version) =>
      db.query(
        `select public.endo_save_patient_reminder_schedule_v2(
          $1::jsonb, $2, $3
        )`,
        [schedule, accepted, version],
      )
    const subscription = (endpoint) =>
      JSON.stringify({
        endpoint,
        keys: { p256dh: 'A'.repeat(64), auth: 'B'.repeat(24) },
      })
    const upsertDevice = (value) =>
      db.query(
        `select public.endo_upsert_patient_reminder_push_subscription_v2(
          $1::jsonb, true, 'endo-reminder-push-v1'
        )`,
        [value],
      )

    await authenticate(patientA)
    await assert.rejects(saveSchedule(false, 'endo-reminders-v1'), /consent is required/i)
    await assert.rejects(saveSchedule(true, 'endo-reminders-v2'), /unsupported schedule consent version/i)
    await saveSchedule(true, 'endo-reminders-v1')
    await upsertDevice(subscription('https://fcm.googleapis.com/patient-a'))

    await authenticate(patientB)
    await assert.rejects(
      upsertDevice(subscription('https://fcm.googleapis.com/patient-b')),
      /enable and consent to a reminder schedule first/i,
    )
    await saveSchedule(true, 'endo-reminders-v1')
    await assert.rejects(
      upsertDevice(subscription('https://fcm.googleapis.com/patient-a')),
      /belongs to another account/i,
    )

    const hiddenSchedule = await db.query(
      'select patient_id from public.patient_reminder_schedules where patient_id = $1',
      [patientA],
    )
    assert.equal(hiddenSchedule.rows.length, 0)
    const ownSchedule = await db.query(
      'select patient_id from public.patient_reminder_schedules where patient_id = $1',
      [patientB],
    )
    assert.deepEqual(ownSchedule.rows, [{ patient_id: patientB }])

    await upsertDevice(subscription('https://fcm.googleapis.com/patient-b'))
    await db.query('select public.endo_revoke_patient_reminder_schedule_v2()')
    const remainingDevices = await db.query(
      'select endpoint from public.patient_reminder_push_subscriptions',
    )
    assert.equal(remainingDevices.rows.length, 0)

    const forbiddenServerCalls = [
      `select * from public.endo_claim_due_patient_reminder_deliveries_v2(now(), 10)`,
      `select public.endo_finish_patient_reminder_delivery_v2(
        '30000000-0000-4000-8000-000000000001'::uuid, 'test'::text, 200::smallint
      )`,
      'select public.endo_prune_patient_reminder_history()',
      `select public.endo_claim_patient_reminder_history_prune_slot(current_date)`,
    ]
    for (const query of forbiddenServerCalls)
      await assert.rejects(db.query(query), /permission denied/i)
  } finally {
    await db.close()
  }
})
