import test from 'node:test'
import assert from 'node:assert/strict'
import { readDoctorDemoEnabled } from '../src/config/doctorDemo.js'
import { createDoctorDemoStore, doctorDemoStorageKey } from '../src/lib/doctorDemoStore.js'
import { getDoctorDemoPatients } from '../src/lib/doctorDemoData.js'
import { doctorDemoRepository } from '../src/services/doctorDemoRepository.js'
import { getBuildEnvironment } from '../scripts/build.js'

test('professional demo requires both explicit preview flags', () => {
  assert.equal(readDoctorDemoEnabled({}), false)
  assert.equal(readDoctorDemoEnabled({ VITE_DOCTOR_DEMO_ENABLED: 'true' }), false)
  assert.equal(
    readDoctorDemoEnabled({
      VITE_DOCTOR_DEMO_ENABLED: 'true',
      VITE_DOCTOR_DEMO_PREVIEW: 'true',
    }),
    true,
  )
})

test('only the dedicated Vercel preview branch gets demo settings and no backend', () => {
  const source = {
    VERCEL: '1',
    VERCEL_ENV: 'preview',
    VERCEL_GIT_COMMIT_REF: 'codex/doctor-demo-preview',
    VITE_SUPABASE_URL: 'https://production.example.invalid',
    VITE_SUPABASE_ANON_KEY: 'should-not-be-used',
    VITE_DOCTOR_DEMO_ENABLED: 'false',
    VITE_CALCULATORS_ENABLED: 'false',
    VITE_CLINICAL_INTEGRATION_ENABLED: 'true',
  }
  const preview = getBuildEnvironment(source)
  assert.equal(preview.isDoctorDemoPreview, true)
  assert.equal(preview.env.VITE_DOCTOR_DEMO_ENABLED, 'true')
  assert.equal(preview.env.VITE_DOCTOR_DEMO_PREVIEW, 'true')
  assert.equal(preview.env.VITE_SUPABASE_URL, '')
  assert.equal(preview.env.VITE_SUPABASE_ANON_KEY, '')
  assert.equal(preview.env.VITE_CALCULATORS_ENABLED, 'true')
  assert.equal(preview.env.VITE_CLINICAL_INTEGRATION_ENABLED, 'false')
  assert.equal(source.VITE_SUPABASE_URL, 'https://production.example.invalid')
  assert.throws(
    () =>
      getBuildEnvironment({
        ...source,
        VITE_SUPABASE_SERVICE_ROLE_KEY: 'never-expose-this',
      }),
    /cannot expose client-side secrets/,
  )

  const otherPreview = getBuildEnvironment({
    ...source,
    VERCEL_GIT_COMMIT_REF: 'codex/other-preview',
  })
  assert.equal(otherPreview.isDoctorDemoPreview, false)
  assert.equal(otherPreview.env.VITE_DOCTOR_DEMO_ENABLED, 'false')

  const production = getBuildEnvironment({
    ...source,
    VERCEL_ENV: 'production',
    VERCEL_GIT_COMMIT_REF: 'main',
    VITE_SUPABASE_URL: 'https://trlwhngxqfgksiponpzk.supabase.co',
    VITE_SUPABASE_ANON_KEY: 'sb_publishable_production_key',
  })
  assert.equal(production.env.VITE_DOCTOR_DEMO_ENABLED, 'false')
  assert.equal(production.env.VITE_DOCTOR_DEMO_PREVIEW, 'false')
})

test('professional demo state is limited to the current tab and can be cleared', () => {
  const values = new Map()
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  }
  const store = createDoctorDemoStore(storage, true)
  assert.equal(store.read(), false)
  assert.equal(store.start(), true)
  assert.equal(values.get(doctorDemoStorageKey), 'active')
  assert.equal(store.read(), true)
  store.clear()
  assert.equal(store.read(), false)
  assert.equal(createDoctorDemoStore(storage, false).start(), false)
})

test('only three fictional patients are readable and all demo writes reject', async () => {
  const patients = await doctorDemoRepository.listPatients()
  assert.equal(patients.length, 3)
  assert.deepEqual(
    patients.map((patient) => patient.full_name),
    ['Ana Exemplo', 'Bruno Exemplo', 'Carla Exemplo'],
  )
  assert.deepEqual(getDoctorDemoPatients().map((patient) => patient.patient_id), patients.map((patient) => patient.patient_id))
  assert.equal(await doctorDemoRepository.canRead(patients[0].patient_id), true)
  assert.equal(await doctorDemoRepository.canRead('00000000-0000-4000-8000-000000000000'), false)
  const { listForDoctor } = doctorDemoRepository
  assert.deepEqual(await listForDoctor(patients[0].patient_id), [])
  await assert.rejects(listForDoctor('00000000-0000-4000-8000-000000000000'), /não encontrado/)
  await assert.rejects(
    doctorDemoRepository.loadPatient('00000000-0000-4000-8000-000000000000'),
    /não encontrado/,
  )
  await assert.rejects(doctorDemoRepository.saveDoctorFib4(patients[0].patient_id, {}), /Indisponível/)
  await assert.rejects(doctorDemoRepository.setPatientVisibility('demo-result', true), /Indisponível/)
  await assert.rejects(doctorDemoRepository.updateDoctorCode('CUSTOM'), /Indisponível/)
})

test('fictional patients have distinct, realistic-looking activity histories', async () => {
  const patients = await doctorDemoRepository.listPatients()
  const ana = await doctorDemoRepository.loadPatient(patients[0].patient_id)
  const bruno = await doctorDemoRepository.loadPatient(patients[1].patient_id)
  const carla = await doctorDemoRepository.loadPatient(patients[2].patient_id)

  assert.equal(ana.entries.length, 13)
  assert.ok(ana.entries[0].weight_kg < ana.entries.at(-1).weight_kg)
  assert.ok(ana.habitLogs.length > 0)

  assert.equal(bruno.entries.length, 5)
  const brunoWeights = bruno.entries.map((entry) => entry.weight_kg)
  assert.ok(Math.max(...brunoWeights) - Math.min(...brunoWeights) < 0.3)
  const dates = bruno.entries.map((entry) => Date.parse(`${entry.entry_date}T00:00:00Z`))
  assert.ok(dates.slice(1).some((date, index) => (dates[index] - date) / 86_400_000 > 20))

  assert.ok(carla.entries.length >= 6)
  assert.equal(carla.profile.goal_weight, null)
  assert.ok(carla.entries.every((entry) => entry.weight_kg === null && entry.waist_cm === null))
  assert.ok(carla.entries.every((entry) => entry.sleep_minutes > 0 && entry.activity_minutes > 0))
  assert.ok(carla.habitLogs.length > 0)
})
