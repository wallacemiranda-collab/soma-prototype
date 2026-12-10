import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, webcrypto } from 'node:crypto'
import { createVapidSetupHandler } from '../supabase/functions/endo-reminder-vapid-setup/setup.mjs'

const token = 'setup-dispatch-secret-for-tests-only'
const fixedNow = new Date('2026-12-10T15:00:30.000Z')

function signedRequest(method = 'POST', includeSignature = true) {
  const timestamp = String(Math.floor(fixedNow.getTime() / 60_000))
  const headers = {}
  if (includeSignature) {
    headers['x-endo-dispatch-ts'] = timestamp
    headers['x-endo-dispatch-sig'] = createHmac('sha256', token)
      .update(`endo-reminder-dispatch-v2:${timestamp}`)
      .digest('hex')
  }
  return new Request('https://edge.example.test/setup', { method, headers })
}

function createHarness({ storeError = null, tokenError = null } = {}) {
  const calls = []
  const logs = []
  const supabase = {
    async rpc(name, args) {
      calls.push({ name, args })
      if (name === 'endo_reminder_dispatch_token')
        return { data: tokenError ? null : token, error: tokenError }
      if (name === 'endo_store_reminder_vapid_keys')
        return { data: null, error: storeError }
      throw new Error(`Unexpected RPC: ${name}`)
    },
  }
  const handler = createVapidSetupHandler({
    supabase,
    cryptoProvider: webcrypto,
    logger: {
      info: (event) => logs.push(event),
      warn: (event) => logs.push(event),
      error: (event) => logs.push(event),
    },
    now: () => fixedNow,
  })
  return { calls, logs, handler }
}

test('VAPID setup rejects non-POST and unsigned requests before reading secrets', async () => {
  const { handler, calls } = createHarness()
  assert.equal((await handler(signedRequest('GET'))).status, 405)
  assert.equal((await handler(signedRequest('POST', false))).status, 401)
  const stale = signedRequest()
  stale.headers.set(
    'x-endo-dispatch-ts',
    String(Math.floor(fixedNow.getTime() / 60_000) - 2),
  )
  assert.equal((await handler(stale)).status, 401)
  assert.deepEqual(calls, [])
})

test('VAPID setup stores the private key and returns only a valid public key', async () => {
  const { handler, calls, logs } = createHarness()
  const response = await handler(signedRequest())
  const body = await response.json()
  const stored = calls.find(({ name }) => name === 'endo_store_reminder_vapid_keys')

  assert.equal(response.status, 200)
  assert.deepEqual(Object.keys(body), ['publicKey'])
  assert.match(body.publicKey, /^[A-Za-z0-9_-]{87}$/)
  assert.equal(Buffer.from(body.publicKey, 'base64url').length, 65)
  assert.equal(Buffer.from(body.publicKey, 'base64url')[0], 4)
  assert.ok(stored)
  assert.equal(stored.args.p_public, body.publicKey)
  assert.match(stored.args.p_private, /^[A-Za-z0-9_-]{43}$/)
  assert.equal(Buffer.from(stored.args.p_private, 'base64url').length, 32)
  assert.equal(JSON.stringify({ body, logs }).includes(stored.args.p_private), false)
  assert.deepEqual(logs, ['reminder_vapid_setup_completed'])
})

test('VAPID setup maps existing or concurrently-created keys to a generic conflict', async () => {
  for (const code of ['55000', '23505']) {
    const { handler, logs } = createHarness({
      storeError: { code, message: 'private payload must not be surfaced' },
    })
    const response = await handler(signedRequest())
    const body = await response.json()

    assert.equal(response.status, 409)
    assert.deepEqual(body, { error: 'setup_already_completed' })
    assert.deepEqual(logs, [])
    assert.doesNotMatch(JSON.stringify(body), /private payload|privateKey/)
  }
})

test('VAPID setup does not expose token lookup errors', async () => {
  const { handler, logs } = createHarness({
    tokenError: { code: 'XX000', message: 'secret details must not be surfaced' },
  })
  const response = await handler(signedRequest())
  const body = await response.json()

  assert.equal(response.status, 503)
  assert.deepEqual(body, { error: 'temporarily_unavailable' })
  assert.deepEqual(logs, ['reminder_vapid_setup_auth_unavailable'])
  assert.doesNotMatch(JSON.stringify({ body, logs }), /secret details/)
})
