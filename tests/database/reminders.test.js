import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { createDispatchSignature } from '../../supabase/functions/endo-reminder-dispatch-v2/dispatch.mjs'

const migration = await readFile(
  new URL('../../supabase/20261206213757_patient_reminders_v2_homologation.sql', import.meta.url),
  'utf8',
)
const pruneGuardMigration = await readFile(
  new URL('../../supabase/20261206223816_patient_reminder_prune_guard_homologation.sql', import.meta.url),
  'utf8',
)
// Keep the actual predecessor SQL so the test starts from the legacy schema.
const legacyMigrations = await Promise.all([
  '20261122150000_patient_reminders_homologation.sql',
  '20261122170000_patient_reminder_push_homologation.sql',
  '20261122183000_restrict_reminder_trigger_function.sql',
].map((name) => readFile(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')))
const patient = '00000000-0000-4000-8000-000000000001'
const secondPatient = '00000000-0000-4000-8000-000000000002'
const realAccount = '00000000-0000-4000-8000-000000000003'
const professional = '00000000-0000-4000-8000-000000000004'
const testPatient = '00000000-0000-4000-8000-000000000005'
const legacySubscription = '20000000-0000-4000-8000-000000000004'

test('the cron SQL HMAC format matches the Edge Function signature', async () => {
  const db = new PGlite({ extensions: { pgcrypto } })
  const timestamp = '29894400'
  const secret = 'synthetic-hmac-test-secret'
  try {
    await db.exec('create schema extensions; create extension pgcrypto with schema extensions')
    const { rows } = await db.query(
      `select encode(
        extensions.hmac(
          convert_to('endo-reminder-dispatch-v2:' || $1, 'UTF8'),
          convert_to($2, 'UTF8'),
          'sha256'
        ),
        'hex'
      ) as signature`,
      [timestamp, secret],
    )
    assert.equal(await createDispatchSignature(secret, timestamp), rows[0].signature)
  } finally {
    await db.close()
  }
})

async function database(projectId = 'ctcsolobseerqnddahun') {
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
  `)
  return db
}

async function applyLegacyMigrations(db) {
  for (const legacyMigration of legacyMigrations) {
    await db.exec(legacyMigration)
  }
}

async function applyV2Migration(db) {
  await db.exec(`begin;\n${migration}\ncommit;`)
  await db.exec(`begin;\n${pruneGuardMigration}\ncommit;`)
}

async function seedProfiles(db) {
  await db.query(
    `insert into auth.users (id, email) values
      ($1, 'endo-0123456789abcdef-patient@example.invalid'),
      ($2, 'endo-0123456789abcdef-otherpatient@example.invalid'),
      ($3, 'person@example.com'),
      ($4, 'endo-0123456789abcdef-doctor@example.invalid'),
      ($5, 'endo-0123456789abcdef-otherpatient@example.invalid')`,
    [patient, secondPatient, realAccount, professional, testPatient],
  )
  await db.query(
    'insert into public.profiles (id) values ($1), ($2), ($3), ($4), ($5)',
    [patient, secondPatient, realAccount, professional, testPatient],
  )
}

async function seedLegacyReminderData(db) {
  await db.query(
    `insert into public.patient_reminder_preferences
      (patient_id, enabled, time_zone, quiet_start, quiet_end, consent_version, consented_at)
     values ($1, true, 'America/Sao_Paulo', '22:00', '08:00',
       'endo-reminders-homologation-v1', now())`,
    [patient],
  )
  await insertSubscription(
    db,
    legacySubscription,
    patient,
    'https://push.example/legacy-device',
    'endo-reminder-push-homologation-v1',
  )
  await db.query(
    `insert into public.patient_reminder_delivery_queue
      (subscription_id, patient_id, reminder_kind, scheduled_at)
     values ($1, $2, 'daily', now())`,
    [legacySubscription, patient],
  )
}

async function insertSubscription(
  db,
  id,
  patientId,
  endpoint,
  consentVersion = 'endo-reminder-push-homologation-v2',
) {
  return db.query(
    `insert into public.patient_reminder_push_subscriptions
      (id, patient_id, endpoint, p256dh, auth_secret, consent_version, consented_at)
     values ($1, $2, $3, $4, $5, $6, now())`,
    [id, patientId, endpoint, 'A'.repeat(64), 'B'.repeat(24), consentVersion],
  )
}

test('homologation migration refuses production and unknown projects', async () => {
  const db = await database('trlwhngxqfgksiponpzk')
  try {
    await assert.rejects(db.exec(migration), /restricted to synthetic homologation/)
  } finally {
    await db.close()
  }
})

test('daily prune guard migration refuses production', async () => {
  const db = await database('trlwhngxqfgksiponpzk')
  try {
    await assert.rejects(
      db.exec(pruneGuardMigration),
      /restricted to synthetic homologation/,
    )
  } finally {
    await db.close()
  }
})

test('v2 migration rolls back as a unit on failure', async () => {
  const db = await database()
  try {
    await seedProfiles(db)
    await applyLegacyMigrations(db)
    await seedLegacyReminderData(db)
    await assert.rejects(
      db.exec(`begin;\n${migration}\nselect 1 / 0;\ncommit;`),
      /division by zero/i,
    )
    await db.exec('rollback')
    assert.equal(
      (await db.query("select to_regclass('public.patient_reminder_schedules') as schedule_table")).rows[0].schedule_table,
      null,
    )
    assert.equal(
      (await db.query('select count(*)::integer as count from public.patient_reminder_push_subscriptions')).rows[0].count,
      1,
    )
    assert.equal(
      (await db.query('select count(*)::integer as count from public.patient_reminder_delivery_queue')).rows[0].count,
      1,
    )
  } finally {
    await db.close()
  }
})

test('v2 migration finds legacy constraints even when their generated names differ', async () => {
  const db = await database()
  try {
    await seedProfiles(db)
    await applyLegacyMigrations(db)
    await seedLegacyReminderData(db)
    await db.exec(`
      alter table public.patient_reminder_push_subscriptions
        rename constraint patient_reminder_push_subscriptions_consent_version_check
        to legacy_push_consent_unusual_name;
      alter table public.patient_reminder_push_subscriptions
        rename constraint patient_reminder_push_subscriptions_patient_id_fkey
        to legacy_patient_fk_unusual_name;
    `)
    await applyV2Migration(db)
    const constraints = (
      await db.query(
        `select conname, pg_catalog.pg_get_constraintdef(oid) as definition
         from pg_catalog.pg_constraint
         where conrelid = 'public.patient_reminder_push_subscriptions'::regclass`,
      )
    ).rows
    assert.match(
      constraints.find(({ conname }) => conname === 'patient_reminder_push_consent_v2_check')?.definition ?? '',
      /endo-reminder-push-homologation-v2/,
    )
    assert.match(
      constraints.find(({ conname }) => conname === 'patient_reminder_schedule_patient_fkey')?.definition ?? '',
      /patient_reminder_schedules/,
    )
    assert.equal(
      constraints.some(({ conname }) => conname.includes('unusual_name')),
      false,
    )
  } finally {
    await db.close()
  }
})

test('reminder schema enforces one patient schedule and one logical event per local day', async (t) => {
  const db = await database()
  try {
    await seedProfiles(db)
    await applyLegacyMigrations(db)
    await seedLegacyReminderData(db)
    await applyV2Migration(db)

    await t.test('default schedule is disabled and direct patient writes are revoked', async () => {
      await db.query('insert into public.patient_reminder_schedules (patient_id) values ($1)', [secondPatient])
      const row = (
        await db.query(
          'select enabled, frequency, reminder_time, quiet_hours_enabled, quiet_start, quiet_end from public.patient_reminder_schedules where patient_id=$1',
          [secondPatient],
        )
      ).rows[0]
      assert.deepEqual(row, {
        enabled: false,
        frequency: 'daily',
        reminder_time: '20:00:00',
        quiet_hours_enabled: true,
        quiet_start: '22:00:00',
        quiet_end: '07:00:00',
      })
      await assert.rejects(
        db.query(
          "update public.patient_reminder_schedules set time_zone='Mars/Phobos' where patient_id=$1",
          [secondPatient],
        ),
        /Invalid time zone/,
      )
      assert.equal(
        (await db.query("select has_table_privilege('authenticated','public.patient_reminder_schedules','UPDATE') as allowed")).rows[0].allowed,
        false,
      )
      assert.equal(
        (await db.query("select has_table_privilege('anon','public.patient_reminder_schedules','SELECT') as allowed")).rows[0].allowed,
        false,
      )
      for (const [signature, label] of [
        ['public.endo_upsert_patient_reminder_push_subscription(jsonb,boolean)', 'device enrollment'],
        ['public.endo_save_patient_reminder_schedule(jsonb,boolean)', 'schedule editor'],
        ['public.endo_revoke_patient_reminder_schedule()', 'schedule revocation'],
        ['public.endo_claim_due_patient_reminder_deliveries(timestamptz,integer)', 'legacy dispatcher'],
        ['public.endo_finish_patient_reminder_delivery(uuid,text,smallint)', 'legacy delivery completion'],
      ]) {
        for (const role of ['anon', 'authenticated', 'service_role']) {
          assert.equal(
            (await db.query(
              `select has_function_privilege($1, $2, 'EXECUTE') as allowed`,
              [role, signature],
            )).rows[0].allowed,
            false,
            `${label} must not be executable by ${role}`,
          )
        }
      }
      for (const signature of [
        'public.endo_save_patient_reminder_schedule_v2(jsonb,boolean)',
        'public.endo_revoke_patient_reminder_schedule_v2()',
        'public.endo_upsert_patient_reminder_push_subscription_v2(jsonb,boolean)',
        'public.endo_remove_patient_reminder_push_subscription_v2(text)',
      ]) {
        assert.equal(
          (await db.query(
            `select has_function_privilege('authenticated', $1, 'EXECUTE') as allowed`,
            [signature],
          )).rows[0].allowed,
          true,
        )
        for (const role of ['anon', 'service_role']) {
          assert.equal(
            (await db.query(
              `select has_function_privilege($1, $2, 'EXECUTE') as allowed`,
              [role, signature],
            )).rows[0].allowed,
            false,
            `patient RPC must not be executable by ${role}`,
          )
        }
      }
      for (const role of ['anon', 'authenticated']) {
        assert.equal(
          (await db.query(
            `select has_function_privilege($1, 'public.endo_claim_due_patient_reminder_deliveries_v2(timestamptz,integer)', 'EXECUTE') as allowed`,
            [role],
          )).rows[0].allowed,
          false,
        )
      }
      assert.equal(
        (await db.query(
          "select has_function_privilege('service_role', 'public.endo_claim_due_patient_reminder_deliveries_v2(timestamptz,integer)', 'EXECUTE') as allowed",
        )).rows[0].allowed,
        true,
      )
      const migrated = (
        await db.query(
          `select enabled, frequency, time_zone, quiet_start, quiet_end
           from public.patient_reminder_schedules where patient_id=$1`,
          [patient],
        )
      ).rows[0]
      assert.deepEqual(migrated, {
        enabled: false,
        frequency: 'daily',
        time_zone: 'America/Sao_Paulo',
        quiet_start: '22:00:00',
        quiet_end: '07:00:00',
      })
      assert.equal(
        (await db.query('select count(*)::integer as count from public.patient_reminder_push_subscriptions where patient_id=$1', [patient])).rows[0].count,
        0,
      )
      assert.equal(
        (await db.query('select count(*)::integer as count from public.patient_reminder_delivery_queue where patient_id=$1', [patient])).rows[0].count,
        0,
      )
    })

    await t.test('new schedule rows accept devices without a legacy preference', async () => {
      await db.query(
        'insert into public.patient_reminder_schedules (patient_id) values ($1)',
        [realAccount],
      )
      await insertSubscription(
        db,
        '20000000-0000-4000-8000-000000000005',
        realAccount,
        'https://push.example/new-device',
      )
      await assert.rejects(
        insertSubscription(
          db,
          '20000000-0000-4000-8000-000000000008',
          realAccount,
          'https://push.example/old-consent-device',
          'endo-reminder-push-homologation-v1',
        ),
        /patient_reminder_push_consent_v2_check/,
      )
      assert.equal(
        (await db.query('select count(*)::integer as count from public.patient_reminder_push_subscriptions where patient_id=$1', [realAccount])).rows[0].count,
        1,
      )
    })

    await t.test('v2 patient RPCs enforce schedule consent and per-device consent separately', async () => {
      const schedule = {
        frequency: 'fortnightly',
        weekday: 3,
        reminderTime: '08:30',
        timeZone: 'America/Sao_Paulo',
        quiet: { enabled: true, start: '22:00', end: '07:00' },
      }
      const subscription = {
        endpoint: 'https://fcm.googleapis.com/fcm/send/patient-device',
        keys: { p256dh: 'A'.repeat(64), auth: 'B'.repeat(24) },
      }
      const secondSubscription = {
        endpoint: 'https://fcm.googleapis.com/fcm/send/patient-device-two',
        keys: { p256dh: 'C'.repeat(64), auth: 'D'.repeat(24) },
      }
      await db.query(
        `update public.patient_reminder_schedules
         set enabled=true, consent_version='endo-reminders-v2', consented_at=now(),
             consent_revoked_at=null
         where patient_id=$1`,
        [secondPatient],
      )
      await insertSubscription(
        db,
        '20000000-0000-4000-8000-000000000009',
        secondPatient,
        'https://fcm.googleapis.com/fcm/send/another-patient-device',
      )
      await db.query(
        "select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)",
        [testPatient, JSON.stringify({ email: 'endo-0123456789abcdef-otherpatient@example.invalid' })],
      )
      await db.exec('set role authenticated')
      let insertedId
      try {
        await assert.rejects(
          db.query(
            'select public.endo_save_patient_reminder_schedule_v2($1::jsonb, false)',
            [JSON.stringify(schedule)],
          ),
          /Patient consent is required/,
        )
        await assert.rejects(
          db.query(
            'select public.endo_upsert_patient_reminder_push_subscription_v2($1::jsonb, true)',
            [JSON.stringify(subscription)],
          ),
          /Enable and consent to a reminder schedule first/,
        )
        await assert.rejects(
          db.query(
            'select public.endo_save_patient_reminder_schedule_v2($1::jsonb, true)',
            [JSON.stringify({ ...schedule, timeZone: 'Mars/Phobos' })],
          ),
          /Invalid time zone/,
        )
        await assert.rejects(
          db.query(
            'select public.endo_save_patient_reminder_schedule_v2($1::jsonb, true)',
            [JSON.stringify({ ...schedule, reminderTime: '23:00' })],
          ),
          /Reminder time falls within quiet hours/,
        )
        await assert.rejects(
          db.query(
            'select public.endo_save_patient_reminder_schedule_v2($1::jsonb, true)',
            [JSON.stringify({ ...schedule, weekday: 7 })],
          ),
          /A valid weekday is required/,
        )
        await db.query(
          'select public.endo_save_patient_reminder_schedule_v2($1::jsonb, true)',
          [JSON.stringify(schedule)],
        )
        const saved = (
          await db.query(
            `select enabled, frequency, weekday, consent_version,
                    quiet_hours_enabled,
                    consent_revoked_at, activated_local_date
             from public.patient_reminder_schedules where patient_id=$1`,
            [testPatient],
          )
        ).rows[0]
        assert.equal(saved.enabled, true)
        assert.equal(saved.frequency, 'fortnightly')
        assert.equal(saved.weekday, 3)
        assert.equal(saved.consent_version, 'endo-reminders-v2')
        assert.equal(saved.quiet_hours_enabled, true)
        assert.equal(saved.consent_revoked_at, null)
        assert.ok(saved.activated_local_date)

        await db.query(
          'select public.endo_save_patient_reminder_schedule_v2($1::jsonb, true)',
          [JSON.stringify({
            ...schedule,
            reminderTime: '23:00',
            quiet: { ...schedule.quiet, enabled: false },
          })],
        )
        assert.equal(
          (await db.query(
            'select quiet_hours_enabled from public.patient_reminder_schedules where patient_id=$1',
            [testPatient],
          )).rows[0].quiet_hours_enabled,
          false,
        )
        await db.query(
          'select public.endo_save_patient_reminder_schedule_v2($1::jsonb, true)',
          [JSON.stringify(schedule)],
        )

        await assert.rejects(
          db.query(
            'select public.endo_upsert_patient_reminder_push_subscription_v2($1::jsonb, false)',
            [JSON.stringify(subscription)],
          ),
          /Device push consent is required/,
        )
        await assert.rejects(
          db.query(
            'select public.endo_upsert_patient_reminder_push_subscription_v2($1::jsonb, true)',
            [JSON.stringify({ ...subscription, endpoint: 'https://attacker.example/push' })],
          ),
          /Invalid push subscription/,
        )
        await assert.rejects(
          db.query(
            'select public.endo_upsert_patient_reminder_push_subscription_v2($1::jsonb, true)',
            [JSON.stringify({ ...subscription, endpoint: 'https://fcm.googleapis.com/fcm/send/another-patient-device' })],
          ),
          /belongs to another account/,
        )
        insertedId = (
          await db.query(
            'select public.endo_upsert_patient_reminder_push_subscription_v2($1::jsonb, true) as id',
            [JSON.stringify(subscription)],
          )
        ).rows[0].id
        assert.ok(insertedId)
        await db.query(
          'select public.endo_upsert_patient_reminder_push_subscription_v2($1::jsonb, true)',
          [JSON.stringify(secondSubscription)],
        )
        await db.exec('reset role')
        assert.equal(
          (await db.query(
            `select consent_version from public.patient_reminder_push_subscriptions
             where id=$1`,
            [insertedId],
          )).rows[0].consent_version,
          'endo-reminder-push-homologation-v2',
        )
        await db.exec('set role authenticated')
        await db.query(
          'select public.endo_remove_patient_reminder_push_subscription_v2($1)',
          [subscription.endpoint],
        )
        assert.equal(
          (await db.query(
            'select count(*)::integer as count from public.patient_reminder_push_subscriptions where patient_id=$1',
            [testPatient],
          )).rows[0].count,
          1,
        )
        await db.query(
          'select public.endo_upsert_patient_reminder_push_subscription_v2($1::jsonb, true)',
          [JSON.stringify(subscription)],
        )

        await db.query(
          'select public.endo_revoke_patient_reminder_schedule_v2()',
        )
        await db.exec('reset role')
        assert.deepEqual(
          (await db.query(
            `select enabled, consent_revoked_at is not null as revoked
             from public.patient_reminder_schedules where patient_id=$1`,
            [testPatient],
          )).rows[0],
          { enabled: false, revoked: true },
        )
        assert.equal(
          (await db.query(
            'select count(*)::integer as count from public.patient_reminder_push_subscriptions where patient_id=$1',
            [testPatient],
          )).rows[0].count,
          0,
        )
        assert.equal(
          (await db.query(
            'select count(*)::integer as count from public.patient_reminder_push_subscriptions where patient_id=$1',
            [secondPatient],
          )).rows[0].count,
          1,
        )
        await db.exec('set role authenticated')
        await db.query(
          'select public.endo_save_patient_reminder_schedule_v2($1::jsonb, true)',
          [JSON.stringify(schedule)],
        )
        assert.equal(
          (await db.query(
            'select count(*)::integer as count from public.patient_reminder_push_subscriptions where patient_id=$1',
            [testPatient],
          )).rows[0].count,
          0,
        )
        await assert.rejects(
          db.query(
            'select public.endo_upsert_patient_reminder_push_subscription_v2($1::jsonb, false)',
            [JSON.stringify(subscription)],
          ),
          /Device push consent is required/,
        )
        await db.query(
          'select public.endo_upsert_patient_reminder_push_subscription_v2($1::jsonb, true)',
          [JSON.stringify(subscription)],
        )
      } finally {
        await db.exec('reset role')
      }
      await db.query(
        `update public.patient_reminder_schedules
         set enabled=false
         where patient_id=$1`,
        [secondPatient],
      )
    })

    await t.test('service dispatcher creates one due delivery and retries safely', async () => {
      const dueAtDate = new Date(Math.floor(Date.now() / 60_000) * 60_000)
      const dueAt = dueAtDate.toISOString()
      const pNow = new Date(Date.now() + 10_000).toISOString()
      const reminderTime = dueAt.slice(11, 16)
      await db.query(
        `update public.patient_reminder_schedules
         set enabled=true, frequency='daily', weekday=null, reminder_time=$2,
             time_zone='UTC', quiet_hours_enabled=false,
             quiet_start='22:00', quiet_end='07:00',
             consent_version='endo-reminders-v2', consented_at=now(),
             consent_revoked_at=null, activated_local_date=null
         where patient_id=$1`,
        [testPatient, reminderTime],
      )
      await db.query(
        "select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false)",
      )
      await db.exec('set role service_role')
      try {
        const first = (
          await db.query(
            'select * from public.endo_claim_due_patient_reminder_deliveries_v2($1::timestamptz, 50)',
            [pNow],
          )
        ).rows
        assert.equal(first.length, 1)
        assert.equal(first[0].endpoint, 'https://fcm.googleapis.com/fcm/send/patient-device')
        assert.equal(new Date(first[0].scheduled_at).toISOString(), dueAt)
        const duplicate = (
          await db.query(
            'select * from public.endo_claim_due_patient_reminder_deliveries_v2($1::timestamptz, 50)',
            [dueAt],
          )
        ).rows
        assert.deepEqual(duplicate, [])
        await db.query(
          'select public.endo_finish_patient_reminder_delivery_v2($1, $2, $3)',
          [first[0].delivery_id, 'failed', 503],
        )
        const retryAt = (
          await db.query(
            `select status, attempts, next_attempt_at
             from public.patient_reminder_delivery_attempts where id=$1`,
            [first[0].delivery_id],
          )
        ).rows[0]
        assert.equal(retryAt.status, 'failed')
        assert.equal(retryAt.attempts, 1)
        const retryAtMs = new Date(retryAt.next_attempt_at).getTime()
        await db.query(
          `update public.patient_reminder_schedules
           set quiet_hours_enabled=true,
               quiet_start=date_trunc('minute', $2::timestamptz)::time,
               quiet_end=(date_trunc('minute', $2::timestamptz) + interval '10 minutes')::time
           where patient_id=$1`,
          [testPatient, new Date(retryAtMs).toISOString()],
        )
        assert.deepEqual(
          (await db.query(
            'select * from public.endo_claim_due_patient_reminder_deliveries_v2($1::timestamptz, 50)',
            [new Date(retryAtMs - 60_001).toISOString()],
          )).rows,
          [],
        )
        assert.deepEqual(
          (await db.query(
            'select * from public.endo_claim_due_patient_reminder_deliveries_v2($1::timestamptz, 50)',
            [new Date(retryAtMs).toISOString()],
          )).rows,
          [],
        )
        const quietEnd = new Date(
          Math.floor(retryAtMs / 60_000) * 60_000 + 10 * 60_000,
        ).toISOString()
        const retry = (
          await db.query(
            'select * from public.endo_claim_due_patient_reminder_deliveries_v2($1::timestamptz, 50)',
            [quietEnd],
          )
        ).rows
        assert.equal(retry.length, 1)
        assert.equal(retry[0].delivery_id, first[0].delivery_id)
        await db.query(
          'select public.endo_finish_patient_reminder_delivery_v2($1, $2, $3)',
          [retry[0].delivery_id, 'sent', 201],
        )
        assert.deepEqual(
          (await db.query(
            `select d.status as dispatch_status, a.status as delivery_status,
                    a.attempts, a.response_status
             from public.patient_reminder_dispatches d
             join public.patient_reminder_delivery_attempts a on a.dispatch_id=d.id
             where a.id=$1`,
            [first[0].delivery_id],
          )).rows[0],
          {
            dispatch_status: 'sent',
            delivery_status: 'sent',
            attempts: 2,
            response_status: 201,
          },
        )
      } finally {
        await db.exec('reset role')
      }
    })

    await t.test('weekly and fortnightly schedules validate weekday, consent and activation', async () => {
      await assert.rejects(
        db.query(
          `update public.patient_reminder_schedules
           set enabled=true, frequency='fortnightly', weekday=5, consent_version='endo-reminders-v2', consented_at=now()
           where patient_id=$1`,
          [realAccount],
        ),
        /patient_reminder_schedule_consent/,
      )
      await db.query(
        `update public.patient_reminder_schedules
         set enabled=true, frequency='weekly', weekday=5, reminder_time='20:00',
             consent_version='endo-reminders-v2', consented_at=now()
         where patient_id=$1`,
        [secondPatient],
      )
      await assert.rejects(
        db.query(
          `update public.patient_reminder_schedules
           set frequency='weekly', weekday=null where patient_id=$1`,
          [realAccount],
        ),
        /patient_reminder_schedule_weekday/,
      )
      await assert.rejects(
        db.query(
          `update public.patient_reminder_schedules
           set reminder_time='23:00' where patient_id=$1`,
          [realAccount],
        ),
        /patient_reminder_schedule_outside_quiet/,
      )
    })

    await t.test('patient-level idempotency allows multiple devices but not a second event that day', async () => {
      const dispatchId = '10000000-0000-4000-8000-000000000001'
      const subscription1 = '20000000-0000-4000-8000-000000000001'
      const subscription2 = '20000000-0000-4000-8000-000000000002'
      await insertSubscription(db, subscription1, patient, 'https://push.example/device-one')
      await insertSubscription(db, subscription2, patient, 'https://push.example/device-two')
      await db.query(
        `insert into public.patient_reminder_dispatches (id, patient_id, local_date, scheduled_at)
         values ($1, $2, date '2026-12-06', timestamptz '2026-12-06 23:00:00+00')`,
        [dispatchId, patient],
      )
      const generated = (
        await db.query(
          "select extract(epoch from (scheduled_at + interval '2 hours' - scheduled_at))::integer as delivery_window from public.patient_reminder_dispatches where id=$1",
          [dispatchId],
        )
      ).rows[0]
      assert.equal(generated.delivery_window, 7200)
      await db.query(
        `insert into public.patient_reminder_delivery_attempts (dispatch_id, subscription_id)
         values ($1, $2), ($1, $3)`,
        [dispatchId, subscription1, subscription2],
      )
      await assert.rejects(
        db.query(
          `insert into public.patient_reminder_dispatches (patient_id, local_date, scheduled_at)
           values ($1, date '2026-12-06', now())`,
          [patient],
        ),
        /patient_reminder_one_dispatch_per_patient_day/,
      )
      await db.query(
        `insert into public.patient_reminder_dispatches (patient_id, local_date, scheduled_at)
         values ($1, date '2026-12-06', now())`,
        [secondPatient],
      )
      await assert.rejects(
        db.query(
          `insert into public.patient_reminder_delivery_attempts (dispatch_id, subscription_id)
           values ($1, $2)`,
          [dispatchId, subscription1],
        ),
        /patient_reminder_one_attempt_per_device/,
      )
    })

    await t.test('only the matching synthetic patient can read their own schedule and dispatch', async () => {
      await db.query(
        `insert into public.patient_reminder_dispatches (patient_id, local_date, scheduled_at)
         values ($1, date '2026-12-07', now())`,
        [patient],
      )
      await db.query(
        "select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)",
        [patient, JSON.stringify({ email: 'endo-0123456789abcdef-patient@example.invalid' })],
      )
      await db.exec('set role authenticated')
      try {
        assert.equal(
          (await db.query('select count(*)::integer as count from public.patient_reminder_schedules')).rows[0].count,
          1,
        )
        assert.equal(
          (await db.query('select count(*)::integer as count from public.patient_reminder_dispatches')).rows[0].count,
          2,
        )
        await db.query(
          "select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)",
          [realAccount, JSON.stringify({ email: 'person@example.com' })],
        )
        assert.equal(
          (await db.query('select count(*)::integer as count from public.patient_reminder_schedules')).rows[0].count,
          0,
        )
        await db.query(
          "select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)",
          [professional, JSON.stringify({ email: 'endo-0123456789abcdef-doctor@example.invalid' })],
        )
        assert.equal(
          (await db.query('select count(*)::integer as count from public.patient_reminder_dispatches')).rows[0].count,
          0,
        )
      } finally {
        await db.exec('reset role')
      }
    })

    await t.test('history pruning is service-only and cascades device attempts at 90 days', async () => {
      const oldDispatch = '10000000-0000-4000-8000-000000000002'
      const subscription = '20000000-0000-4000-8000-000000000003'
      await insertSubscription(db, subscription, patient, 'https://push.example/old-device')
      await db.query(
        `insert into public.patient_reminder_dispatches (id, patient_id, local_date, scheduled_at)
         values ($1, $2, current_date - 91, now() - interval '91 days')`,
        [oldDispatch, patient],
      )
      await db.query(
        'insert into public.patient_reminder_delivery_attempts (dispatch_id, subscription_id) values ($1, $2)',
        [oldDispatch, subscription],
      )
      assert.equal(
        (await db.query("select has_function_privilege('authenticated','public.endo_prune_patient_reminder_history()','EXECUTE') as allowed")).rows[0].allowed,
        false,
      )
      await db.query(
        "select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false)",
      )
      await db.exec('set role service_role')
      try {
        assert.equal(
          (await db.query('select public.endo_prune_patient_reminder_history() as deleted')).rows[0].deleted,
          1,
        )
      } finally {
        await db.exec('reset role')
      }
      assert.equal(
        (await db.query('select count(*)::integer as count from public.patient_reminder_delivery_attempts where dispatch_id=$1', [oldDispatch])).rows[0].count,
        0,
      )
    })

    await t.test('daily prune slot is durable, monotonic and service-only', async () => {
      const today = (await db.query("select (now() at time zone 'UTC')::date as day")).rows[0].day
      const yesterday = (await db.query("select ((now() at time zone 'UTC')::date - 1) as day")).rows[0].day
      const tomorrow = (await db.query("select ((now() at time zone 'UTC')::date + 1) as day")).rows[0].day
      for (const role of ['anon', 'authenticated'])
        assert.equal(
          (await db.query(
            'select has_function_privilege($1, $2, \'EXECUTE\') as allowed',
            [role, 'public.endo_claim_patient_reminder_history_prune_slot(date)'],
          )).rows[0].allowed,
          false,
        )
      assert.equal(
        (await db.query("select has_function_privilege('service_role', 'public.endo_claim_patient_reminder_history_prune_slot(date)', 'EXECUTE') as allowed")).rows[0].allowed,
        true,
      )
      assert.equal(
        (await db.query("select relrowsecurity from pg_catalog.pg_class where oid='public.patient_reminder_maintenance_state'::regclass")).rows[0].relrowsecurity,
        true,
      )
      await db.query("select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false)")
      await db.exec('set role service_role')
      try {
        assert.equal(
          (await db.query('select public.endo_claim_patient_reminder_history_prune_slot($1::date) as claimed', [today])).rows[0].claimed,
          true,
        )
        assert.equal(
          (await db.query('select public.endo_claim_patient_reminder_history_prune_slot($1::date) as claimed', [today])).rows[0].claimed,
          false,
        )
        await assert.rejects(
          db.query('select public.endo_claim_patient_reminder_history_prune_slot($1::date)', [yesterday]),
          /current UTC date is required/i,
        )
        await assert.rejects(
          db.query('select public.endo_claim_patient_reminder_history_prune_slot($1::date)', [tomorrow]),
          /current UTC date is required/i,
        )
        assert.equal(
          (await db.query('select public.endo_claim_patient_reminder_history_prune_slot($1::date) as claimed', [today])).rows[0].claimed,
          false,
        )
      } finally {
        await db.exec('reset role')
      }
    })

    await t.test('disabling reminders removes every device and its delivery attempts', async () => {
      await db.query(
        `update public.patient_reminder_schedules
         set enabled=true, consent_version='endo-reminders-v2', consented_at=now()
         where patient_id=$1`,
        [patient],
      )
      const dispatchId = '10000000-0000-4000-8000-000000000003'
      await db.query(
        `insert into public.patient_reminder_dispatches (id, patient_id, local_date, scheduled_at)
         values ($1, $2, date '2026-12-08', now())`,
        [dispatchId, patient],
      )
      await db.query(
        `insert into public.patient_reminder_push_subscriptions
          (id, patient_id, endpoint, p256dh, auth_secret, consent_version, consented_at)
         values ($1, $2, 'https://push.example/revocation-device', $3, $4,
           'endo-reminder-push-homologation-v2', now())`,
        ['20000000-0000-4000-8000-000000000006', patient, 'A'.repeat(64), 'B'.repeat(24)],
      )
      await db.query(
        `insert into public.patient_reminder_delivery_attempts (dispatch_id, subscription_id)
         values ($1, $2)`,
        [dispatchId, '20000000-0000-4000-8000-000000000006'],
      )
      await db.query(
        `update public.patient_reminder_schedules
         set enabled=false, consent_revoked_at=now()
         where patient_id=$1`,
        [patient],
      )
      assert.equal(
        (await db.query('select count(*)::integer as count from public.patient_reminder_push_subscriptions where patient_id=$1', [patient])).rows[0].count,
        0,
      )
      assert.equal(
        (await db.query('select count(*)::integer as count from public.patient_reminder_delivery_attempts where dispatch_id=$1', [dispatchId])).rows[0].count,
        0,
      )
      assert.equal(
        (await db.query('select count(*)::integer as count from public.patient_reminder_delivery_queue where patient_id=$1', [patient])).rows[0].count,
        0,
      )
    })

    await t.test('re-enabling after revocation requires a fresh device subscription', async () => {
      await db.query(
        `update public.patient_reminder_schedules
         set enabled=true, consent_version='endo-reminders-v2', consented_at=now(),
             consent_revoked_at=null
         where patient_id=$1`,
        [patient],
      )
      assert.equal(
        (await db.query('select count(*)::integer as count from public.patient_reminder_push_subscriptions where patient_id=$1', [patient])).rows[0].count,
        0,
      )
      await insertSubscription(
        db,
        '20000000-0000-4000-8000-000000000007',
        patient,
        'https://push.example/re-enrolled-device',
      )
      assert.equal(
        (await db.query('select count(*)::integer as count from public.patient_reminder_push_subscriptions where patient_id=$1', [patient])).rows[0].count,
        1,
      )
    })

    await t.test('account deletion cascades legacy and new reminder data', async () => {
      await db.query('delete from auth.users where id=$1', [patient])
      for (const [table, ownerColumn] of [
        ['profiles', 'id'],
        ['patient_reminder_preferences', 'patient_id'],
        ['patient_reminder_rules', 'patient_id'],
        ['patient_reminder_schedules', 'patient_id'],
        ['patient_reminder_dispatches', 'patient_id'],
        ['patient_reminder_push_subscriptions', 'patient_id'],
      ]) {
        assert.equal(
          (await db.query(`select count(*)::integer as count from public.${table} where ${ownerColumn}=$1`, [patient])).rows[0].count,
          0,
        )
      }
      assert.equal(
        (await db.query(
          `select count(*)::integer as count
           from public.patient_reminder_delivery_attempts a
           join public.patient_reminder_dispatches d on d.id=a.dispatch_id
           where d.patient_id=$1`,
          [patient],
        )).rows[0].count,
        0,
      )
    })
  } finally {
    await db.close()
  }
})
