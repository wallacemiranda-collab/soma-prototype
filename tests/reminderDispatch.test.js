import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import {
  constantTimeHexMatch,
  createReminderDispatchHandler,
  deliveryResultForStatus,
  isDispatchTimestampInWindow,
  isAllowedPushEndpoint,
  verifyDispatchSignature,
} from '../supabase/functions/endo-reminder-dispatch-v2/dispatch.mjs'

const token = 'dispatch-secret-for-tests-only'
const vapidCredentials = {
  publicKey: 'test-public-key',
  privateKey: 'test-private-key',
}

function delivery(index) {
  return {
    delivery_id: `10000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    subscription_id: `20000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    endpoint: `https://fcm.googleapis.com/device/${index}`,
    p256dh: `public-key-${index}`,
    auth_secret: `auth-secret-${index}`,
    scheduled_at: '2026-12-06T23:00:00.000Z',
  }
}

function createHarness({
  deliveries = [],
  now = '2026-12-06T12:00:00.000Z',
  push = async () => ({ statusCode: 201 }),
  finishError,
  pruneClaimedDates = new Set(),
  ignoreClaimLimit = false,
} = {}) {
  const calls = []
  const logs = []
  let pruned = 0
  const supabase = {
    async rpc(name, args) {
      calls.push({ name, args })
      if (name === 'endo_reminder_dispatch_token') return { data: token, error: null }
      if (name === 'endo_reminder_vapid_credentials') return { data: vapidCredentials, error: null }
      if (name === 'endo_claim_patient_reminder_history_prune_slot') {
        const date = args.p_utc_date
        if (pruneClaimedDates.has(date)) return { data: false, error: null }
        pruneClaimedDates.add(date)
        return { data: true, error: null }
      }
      if (name === 'endo_prune_patient_reminder_history') {
        pruned += 1
        return { data: 0, error: null }
      }
      if (name === 'endo_claim_due_patient_reminder_deliveries_v2')
        return { data: deliveries.slice(0, ignoreClaimLimit ? undefined : args.p_limit), error: null }
      if (name === 'endo_finish_patient_reminder_delivery_v2')
        return { data: null, error: finishError?.(args) ?? null }
      throw new Error(`Unexpected RPC: ${name}`)
    },
  }
  const handler = createReminderDispatchHandler({
    supabase,
    webPush: { sendNotification: push },
    env: { VAPID_SUBJECT: 'https://endoplus.vercel.app' },
    logger: {
      info: (event) => logs.push(event),
      warn: (event) => logs.push(event),
      error: (event) => logs.push(event),
    },
    now: () => new Date(now),
  })
  return {
    calls,
    logs,
    get pruned() { return pruned },
    handler,
  }
}

function minuteTimestamp(now) {
  return String(Math.floor(new Date(now).getTime() / 60_000))
}

function request(
  dispatchToken = token,
  method = 'POST',
  now = '2026-12-06T12:00:00.000Z',
  timestamp = minuteTimestamp(now),
) {
  const signature = createHmac('sha256', dispatchToken)
    .update(`endo-reminder-dispatch-v2:${timestamp}`)
    .digest('hex')
  return new Request('https://edge.example.test/dispatch', {
    method,
    headers: dispatchToken
      ? {
          'x-endo-dispatch-ts': timestamp,
          'x-endo-dispatch-sig': signature,
        }
      : {},
  })
}

test('dispatch HMAC accepts the current and adjacent minutes and rejects malformed or stale timestamps', async () => {
  const now = new Date('2026-12-06T12:00:30.000Z')
  const minute = minuteTimestamp(now)
  assert.equal(isDispatchTimestampInWindow(String(Number(minute) - 1), now), true)
  assert.equal(isDispatchTimestampInWindow(minute, now), true)
  assert.equal(isDispatchTimestampInWindow(String(Number(minute) + 1), now), true)
  assert.equal(isDispatchTimestampInWindow(String(Number(minute) + 2), now), false)
  assert.equal(isDispatchTimestampInWindow('not-a-minute', now), false)
  assert.equal(isDispatchTimestampInWindow('', now), false)

  const signature = createHmac('sha256', token)
    .update(`endo-reminder-dispatch-v2:${minute}`)
    .digest('hex')
  assert.equal(await verifyDispatchSignature(signature, token, minute, now), true)
  assert.equal(await verifyDispatchSignature(signature, `${token}x`, minute, now), false)
  assert.equal(constantTimeHexMatch(signature, signature), true)
  assert.equal(constantTimeHexMatch(`${signature.slice(0, -1)}0`, signature), false)
  assert.equal(constantTimeHexMatch('short', signature), false)

  const { handler, calls } = createHarness()
  const response = await handler(request('wrong-token'))
  assert.equal(response.status, 401)
  assert.deepEqual(calls.map(({ name }) => name), ['endo_reminder_dispatch_token'])
})

test('missing or expired dispatch timestamps fail before reading credentials', async () => {
  const { handler, calls } = createHarness()
  const missing = await handler(new Request('https://edge.example.test/dispatch', { method: 'POST' }))
  assert.equal(missing.status, 401)
  const legacyTokenOnly = await handler(
    new Request('https://edge.example.test/dispatch', {
      method: 'POST',
      headers: { 'x-endo-dispatch-token': token },
    }),
  )
  assert.equal(legacyTokenOnly.status, 401)

  const now = '2026-12-06T12:00:00.000Z'
  const stale = request(token, 'POST', now, String(Number(minuteTimestamp(now)) - 2))
  assert.equal((await handler(stale)).status, 401)
  assert.deepEqual(calls, [])
})

test('a request replay is accepted while its timestamp remains in the window', async () => {
  const now = '2026-12-06T12:00:00.000Z'
  const harness = createHarness({ now })
  const signed = request(token, 'POST', now)
  assert.equal((await harness.handler(signed.clone())).status, 200)
  assert.equal((await harness.handler(signed.clone())).status, 200)
  assert.equal(
    harness.calls.filter(({ name }) => name === 'endo_claim_due_patient_reminder_deliveries_v2').length,
    2,
  )
})

test('dispatcher sends generic notifications in a capped batch and records mapped statuses', async () => {
  const statuses = [201, 202, 404, 410, 429, 503, 400]
  const deliveries = statuses.map((_, index) => delivery(index + 1))
  const finishResults = new Map()
  const observed = []
  const harness = createHarness({
    deliveries,
    push: async (subscription, payload, options) => {
      observed.push({ subscription, payload, options })
      const index = Number(subscription.endpoint.split('/').at(-1)) - 1
      if (index === 2 || index === 3 || index === 4 || index === 5 || index === 6) {
        throw Object.assign(new Error('provider response contains private details'), {
          statusCode: statuses[index],
        })
      }
      return { statusCode: statuses[index] }
    },
  })
  const response = await harness.handler(request())
  const body = await response.json()
  assert.equal(response.status, 200)
  assert.deepEqual(body, {
    accepted: true,
    claimed: 7,
    sent: 2,
    failed: 3,
    expired: 2,
    revokedDuringSend: 0,
    finishErrors: 0,
  })
  assert.equal(harness.calls.find(({ name }) => name === 'endo_claim_due_patient_reminder_deliveries_v2').args.p_limit, 50)
  assert.equal(observed.length, 7)
  assert.deepEqual(JSON.parse(observed[0].payload), {
    title: 'Endo+',
    body: 'Endo+: hora de fazer a anotação do dia',
    data: { path: '/lembretes' },
  })
  assert.equal(observed[0].options.TTL, 3600)
  assert.equal(observed[0].options.urgency, 'normal')
  assert.equal(observed[0].options.timeout, 10_000)
  const finishes = harness.calls.filter(({ name }) => name === 'endo_finish_patient_reminder_delivery_v2')
  assert.deepEqual(finishes.map(({ args }) => [args.p_result, args.p_response_status]), [
    ['sent', 201], ['sent', 202], ['expired', 404], ['expired', 410],
    ['failed', 429], ['failed', 503], ['failed', 400],
  ])
  const observable = JSON.stringify({ body, logs: harness.logs })
  assert.doesNotMatch(observable, /provider response contains private details|fcm\.googleapis|auth-secret|test-private-key/)
})

test('dispatcher never sends more than 50 claimed deliveries and caps concurrency at eight', async () => {
  let sent = 0
  let active = 0
  let peak = 0
  const harness = createHarness({
    deliveries: Array.from({ length: 55 }, (_, index) => delivery(index + 1)),
    ignoreClaimLimit: true,
    push: async () => {
      sent += 1
      active += 1
      peak = Math.max(peak, active)
      await new Promise((resolve) => setTimeout(resolve, 1))
      active -= 1
      return { statusCode: 201 }
    },
  })
  const response = await harness.handler(request())
  const body = await response.json()
  assert.equal(response.status, 200)
  assert.equal(body.claimed, 50)
  assert.equal(body.sent, 50)
  assert.equal(sent, 50)
  assert.ok(peak > 1)
  assert.ok(peak <= 8)
})

test('sending never uses a push endpoint outside the validated provider allowlist', async () => {
  for (const endpoint of [
    'https://fcm.googleapis.com/push',
    'https://updates.push.services.mozilla.com/push',
    'https://web.push.apple.com/push',
    'https://abc.notify.windows.com/push',
  ]) assert.equal(isAllowedPushEndpoint(endpoint), true)
  for (const endpoint of [
    'http://fcm.googleapis.com/push',
    'https://fcm.googleapis.com.attacker.invalid/push',
    'https://fcm.googleapis.com:8443/push',
    'https://attacker.invalid/push',
    'https://user:pass@fcm.googleapis.com/push',
  ]) assert.equal(isAllowedPushEndpoint(endpoint), false)

  let sent = 0
  const item = { ...delivery(1), endpoint: 'https://attacker.invalid/collect' }
  const harness = createHarness({
    deliveries: [item],
    push: async () => { sent += 1; return { statusCode: 201 } },
  })
  const response = await harness.handler(request())
  assert.equal(response.status, 200)
  assert.equal(sent, 0)
  assert.equal(
    harness.calls.find(({ name }) => name === 'endo_finish_patient_reminder_delivery_v2').args.p_result,
    'failed',
  )
})

test('revocation during a push is treated as an expected finish race without retry', async () => {
  const harness = createHarness({
    deliveries: [delivery(1)],
    finishError: () => ({
      code: '22023',
      message: 'Delivery attempt is not processing.',
    }),
  })
  const response = await harness.handler(request())
  assert.equal(response.status, 200)
  assert.equal((await response.json()).revokedDuringSend, 1)
  assert.equal(harness.calls.filter(({ name }) => name === 'endo_finish_patient_reminder_delivery_v2').length, 1)
  assert.ok(harness.logs.includes('reminder_delivery_revoked_during_send'))
})

test('history pruning claims a durable daily slot only during its UTC window', async () => {
  const claimed = new Set()
  const first = createHarness({ now: '2026-12-06T03:16:00.000Z', pruneClaimedDates: claimed })
  const second = createHarness({ now: '2026-12-06T03:27:00.000Z', pruneClaimedDates: claimed })
  await first.handler(request(token, 'POST', '2026-12-06T03:16:00.000Z'))
  await second.handler(request(token, 'POST', '2026-12-06T03:27:00.000Z'))
  assert.equal(first.pruned + second.pruned, 1)

  const outsideWindow = createHarness({ now: '2026-12-06T04:00:00.000Z', pruneClaimedDates: claimed })
  await outsideWindow.handler(request(token, 'POST', '2026-12-06T04:00:00.000Z'))
  assert.equal(outsideWindow.calls.some(({ name }) => name === 'endo_claim_patient_reminder_history_prune_slot'), false)
  assert.equal(outsideWindow.calls.some(({ name }) => name === 'endo_prune_patient_reminder_history'), false)
})

test('dispatcher enforces POST and never logs secrets or delivery identifiers', async () => {
  const harness = createHarness({ deliveries: [delivery(8)] })
  assert.equal((await harness.handler(request(token, 'GET'))).status, 405)
  await harness.handler(request())
  const output = JSON.stringify({ logs: harness.logs })
  assert.doesNotMatch(output, /dispatch-secret-for-tests-only|test-private-key|10000000-0000|fcm\.googleapis/)
  assert.ok(harness.logs.includes('reminder_dispatch_completed'))
})
