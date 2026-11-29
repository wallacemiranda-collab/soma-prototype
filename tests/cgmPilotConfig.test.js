import test from 'node:test'
import assert from 'node:assert/strict'
import { readCgmPilotConfig } from '../src/config/cgmPilot.js'

const enabled = {
  VITE_CGM_PILOT_ENABLED: 'true',
  VITE_HOMOLOGATION_ENABLED: 'true',
  VITE_CGM_PILOT_ENV: 'homologation',
  VITE_DEPLOYMENT_TARGET: 'preview',
  VITE_SUPABASE_URL: 'https://ctcsolobseerqnddahun.supabase.co',
}

test('CGM preview requires the homologation project and preview target', () => {
  assert.deepEqual(readCgmPilotConfig(enabled), { enabled: true, environment: 'homologation' })
  assert.equal(readCgmPilotConfig({ ...enabled, VITE_SUPABASE_URL: 'https://trlwhngxqfgksiponpzk.supabase.co' }).enabled, false)
  assert.equal(readCgmPilotConfig({ ...enabled, VITE_DEPLOYMENT_TARGET: 'production' }).enabled, false)
  assert.equal(readCgmPilotConfig(enabled, true).enabled, false)
})

test('CGM production requires the production build target and production project', () => {
  const production = {
    ...enabled,
    VITE_HOMOLOGATION_ENABLED: 'false',
    VITE_CGM_PILOT_ENV: 'production',
    VITE_DEPLOYMENT_TARGET: 'production',
    VITE_SUPABASE_URL: 'https://trlwhngxqfgksiponpzk.supabase.co',
  }
  assert.deepEqual(readCgmPilotConfig(production), { enabled: true, environment: 'production' })
  assert.equal(readCgmPilotConfig({ ...production, VITE_HOMOLOGATION_ENABLED: 'true' }).enabled, false)
  assert.equal(readCgmPilotConfig({ ...production, VITE_DEPLOYMENT_TARGET: 'preview' }).enabled, false)
  assert.equal(readCgmPilotConfig({ ...production, VITE_SUPABASE_URL: 'https://ctcsolobseerqnddahun.supabase.co' }).enabled, false)
  assert.equal(readCgmPilotConfig({ ...production, VITE_CGM_PILOT_ENABLED: 'false' }).enabled, false)
})
