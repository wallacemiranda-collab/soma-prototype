import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { Buffer } from 'node:buffer'
import {
  canManagePatientReminders,
} from '../src/lib/patientReminderAccess.js'
import {
  decodeVapidPublicKey,
  emptyPatientReminderSchedule,
  matchesReminderVapidKey,
} from '../src/services/patientReminders.js'
import { createReminderServiceWorker } from '../scripts/build.js'

const patient = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'endo-0123456789abcdef-patient@example.invalid',
}

test('only synthetic patient accounts in homologation may manage reminders', () => {
  assert.equal(
    canManagePatientReminders({ homologationEnabled: true, user: patient }),
    true,
  )
  assert.equal(
    canManagePatientReminders({
      homologationEnabled: true,
      isDemo: true,
      user: patient,
    }),
    false,
  )
  assert.equal(
    canManagePatientReminders({
      homologationEnabled: true,
      user: {
        id: '00000000-0000-4000-8000-000000000002',
        email: 'endo-0123456789abcdef-otherpatient@example.invalid',
      },
    }),
    true,
  )
  for (const user of [
    { id: patient.id, email: 'endo-0123456789abcdef-doctor@example.invalid' },
    { id: patient.id, email: 'person@example.com' },
    { id: patient.id, email: 'endo-0123456789abcdef-patient@invalid.example' },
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

test('production reminders require the production feature flag and an authenticated user', () => {
  assert.equal(
    canManagePatientReminders({
      homologationEnabled: false,
      productionEnabled: false,
      user: { id: patient.id, email: 'patient@example.com' },
    }),
    false,
  )
  assert.equal(
    canManagePatientReminders({
      homologationEnabled: false,
      productionEnabled: true,
      user: { id: patient.id, email: 'patient@example.com' },
    }),
    true,
  )
  assert.equal(
    canManagePatientReminders({
      homologationEnabled: false,
      productionEnabled: true,
      isDemo: true,
      user: { id: patient.id, email: 'patient@example.com' },
    }),
    false,
  )
  assert.equal(
    canManagePatientReminders({
      homologationEnabled: false,
      productionEnabled: true,
      user: { email: 'patient@example.com' },
    }),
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
  const template = await readFile(
    new URL('../public/patient-reminders-sw.js', import.meta.url),
    'utf8',
  )
  const source = createReminderServiceWorker(template, false)
  assert.match(source, /Você tem um lembrete/)
  assert.match(source, /new URL\('\/lembretes'/)
  assert.match(source, /includeUncontrolled: true/)
  assert.ok(source.indexOf('await existing.focus()') < source.indexOf('openWindow'))
  assert.doesNotMatch(source, /event\.data/)
  assert.match(source, /Homologation origin required/)
  async function rejectsInstall(hostname, productionEnabled = false) {
    const listeners = {}
    vm.runInNewContext(createReminderServiceWorker(template, productionEnabled), {
      self: {
        location: { hostname, origin: `https://${hostname}` },
        addEventListener: (name, callback) => {
          listeners[name] = callback
        },
      },
      URL,
    })
    let installPromise
    listeners.install({
      waitUntil: (promise) => {
        installPromise = promise
      },
    })
    if (!installPromise) return false
    try {
      await installPromise
      return false
    } catch {
      return true
    }
  }

  assert.equal(
    await rejectsInstall(
      'soma-prototype-nc87-git-codex-945a53-wallace-miranda-s-projects.vercel.app',
    ),
    false,
  )
  assert.equal(
    await rejectsInstall(
      'endoplus-git-codex-fase3-lembretes-wallace-miranda-s-projects.vercel.app',
    ),
    false,
  )
  assert.equal(await rejectsInstall('endoplus.vercel.app'), true)
  assert.equal(await rejectsInstall('endoplus.vercel.app', true), false)
  assert.equal(
    await rejectsInstall('unrelated-git-codex-wallace-miranda-s-projects.vercel.app'),
    true,
  )
})
