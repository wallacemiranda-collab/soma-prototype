import test from 'node:test'
import assert from 'node:assert/strict'
import { isAllowedCgmPdfOrigin } from '../supabase/functions/_shared/cgmPdfOrigin.js'

const production = { supabaseUrl: 'https://trlwhngxqfgksiponpzk.supabase.co' }

test('production CGM PDF function accepts only the official Endo+ domains by default', () => {
  assert.equal(isAllowedCgmPdfOrigin('https://endoplus.vercel.app', production), true)
  assert.equal(isAllowedCgmPdfOrigin('https://endo-plus.vercel.app', production), true)
  assert.equal(isAllowedCgmPdfOrigin('https://soma-prototype-nc87.vercel.app', production), false)
  assert.equal(isAllowedCgmPdfOrigin('https://endoplus-pr-123-wallace-miranda-s-projects.vercel.app', production), false)
})

test('production can allow a specifically configured additional domain', () => {
  assert.equal(
    isAllowedCgmPdfOrigin('https://app.clinicaendocrinos.com.br', {
      ...production,
      configuredOrigins: 'https://app.clinicaendocrinos.com.br',
    }),
    true,
  )
})

test('homologation retains local and Vercel preview access for device testing', () => {
  const staging = { supabaseUrl: 'https://ctcsolobseerqnddahun.supabase.co' }
  assert.equal(isAllowedCgmPdfOrigin('http://localhost:5173', staging), true)
  assert.equal(
    isAllowedCgmPdfOrigin('https://endoplus-feature-123-wallace-miranda-s-projects.vercel.app', staging),
    true,
  )
})
