import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Buffer } from 'node:buffer'
import {
  canManagePatientReminders,
} from '../src/lib/patientReminderAccess.js'
import {
  decodeVapidPublicKey,
  emptyPatientReminderSchedule,
  matchesReminderVapidKey,
} from '../src/services/patientReminders.js'

const patient = { email: 'endo-0123456789abcdef-patient@example.invalid' }

test('only synthetic patient accounts in homologation may manage reminders', () => {
  assert.equal(
    canManagePatientReminders({ homologationEnabled: true, user: patient }),
    true,
  )
  assert.equal(
    canManagePatientReminders({
      homologationEnabled: true,
      user: { email: 'endo-0123456789abcdef-otherpatient@example.invalid' },
    }),
    true,
  )
  for (const user of [
    { email: 'endo-0123456789abcdef-doctor@example.invalid' },
    { email: 'person@example.com' },
    { email: 'endo-0123456789abcdef-patient@invalid.example' },
    null,
  ]) {
    assert.equal(
      canManagePatientReminders({ homologationEnabled: true, user }),
      false,
    )
  }
  assert.equal(
    canManagePatientReminders({ homologationEnabled: false, user: patient }),
    false,
  )
})

test('new reminder schedules are off by default and begin at 20:00', () => {
  const value = emptyPatientReminderSchedule('America/Sao_Paulo')
  assert.equal(value.enabled, false)
  assert.equal(value.consentAccepted, false)
  assert.equal(value.frequency, 'daily')
  assert.equal(value.reminderTime, '20:00')
  assert.deepEqual(value.quiet, {
    enabled: true,
    start: '22:00',
    end: '07:00',
  })
})

test('VAPID public-key decoding accepts only an uncompressed P-256 point', () => {
  const bytes = Uint8Array.from({ length: 65 }, (_, index) => index === 0 ? 4 : index)
  const encoded = Buffer.from(bytes).toString('base64url')
  assert.deepEqual(decodeVapidPublicKey(encoded), bytes)
  assert.throws(() => decodeVapidPublicKey('not-a-key'), /inválida|configurada/)
  assert.throws(
    () => decodeVapidPublicKey(Buffer.from([4, 1, 2]).toString('base64url')),
    /inválida/,
  )
  assert.throws(
    () => decodeVapidPublicKey(Buffer.from([3, ...new Array(64).fill(1)]).toString('base64url')),
    /inválida/,
  )
})

test('existing push subscriptions are reused only with the configured VAPID key', () => {
  const expected = Uint8Array.from([4, 1, 2, 3])
  const sameKey = expected.slice().buffer
  const differentKey = Uint8Array.from([4, 1, 2, 9]).buffer

  assert.equal(
    matchesReminderVapidKey(
      { options: { applicationServerKey: sameKey } },
      expected,
    ),
    true,
  )
  assert.equal(
    matchesReminderVapidKey(
      { options: { applicationServerKey: differentKey } },
      expected,
    ),
    false,
  )
  assert.equal(matchesReminderVapidKey({ options: {} }, expected), false)
  assert.equal(matchesReminderVapidKey(null, expected), false)
})

test('reminder service worker uses generic text and opens the in-app reminder page', async () => {
  const source = await readFile(
    new URL('../public/patient-reminders-sw.js', import.meta.url),
    'utf8',
  )
  assert.match(source, /Você tem um lembrete/)
  assert.match(source, /new URL\('\/lembretes'/)
  assert.match(source, /includeUncontrolled: true/)
  assert.ok(source.indexOf('await existing.focus()') < source.indexOf('openWindow'))
  assert.doesNotMatch(source, /event\.data/)
  assert.match(source, /Homologation origin required/)
  assert.doesNotMatch(source, /endoplus\.vercel\.app/)
})
