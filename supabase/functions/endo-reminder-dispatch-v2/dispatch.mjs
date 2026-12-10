import {
  isDispatchTimestampInWindow,
  verifyDispatchSignature,
} from '../_shared/dispatch-hmac.mjs'

export {
  constantTimeHexMatch,
  createDispatchSignature,
  isDispatchTimestampInWindow,
  verifyDispatchSignature,
} from '../_shared/dispatch-hmac.mjs'

const MAX_BATCH = 50
const SEND_CONCURRENCY = 8
const PRUNE_WINDOW_UTC = { hour: 3, startMinute: 15, endMinute: 30 }
const DISPATCH_TIMESTAMP_HEADER = 'x-endo-dispatch-ts'
const DISPATCH_SIGNATURE_HEADER = 'x-endo-dispatch-sig'
const PUSH_MESSAGE = JSON.stringify({
  title: 'Endo+',
  body: 'Endo+: hora de fazer a anotação do dia',
  data: { path: '/lembretes' },
})

export function deliveryResultForStatus(status) {
  if (status === 201 || status === 202) return 'sent'
  if (status === 404 || status === 410) return 'expired'
  return 'failed'
}

export function isAllowedPushEndpoint(endpoint) {
  try {
    const url = new URL(endpoint)
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return false
    return [
      'fcm.googleapis.com',
      'updates.push.services.mozilla.com',
      'web.push.apple.com',
    ].includes(url.hostname) || /^(?:[a-z0-9-]+\.)?notify\.windows\.com$/i.test(url.hostname)
  } catch {
    return false
  }
}

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

function numericStatus(value) {
  const status = Number(value)
  return Number.isInteger(status) && status >= 100 && status <= 599 ? status : null
}

function statusFromError(error) {
  return numericStatus(error?.statusCode ?? error?.status)
}

function isRevokedDeliveryRace(error) {
  return error?.code === '22023'
    && typeof error?.message === 'string'
    && error.message.includes('Delivery attempt is not processing.')
}

function inPruneWindow(date) {
  return date.getUTCHours() === PRUNE_WINDOW_UTC.hour
    && date.getUTCMinutes() >= PRUNE_WINDOW_UTC.startMinute
    && date.getUTCMinutes() < PRUNE_WINDOW_UTC.endMinute
}

function logEvent(logger, method, event) {
  if (typeof logger?.[method] === 'function') logger[method](event)
}

async function runDailyPrune(supabase, date, logger) {
  if (!inPruneWindow(date)) return

  const utcDate = date.toISOString().slice(0, 10)
  let claim
  try {
    claim = await supabase.rpc(
      'endo_claim_patient_reminder_history_prune_slot',
      { p_utc_date: utcDate },
    )
  } catch {
    logEvent(logger, 'warn', 'reminder_prune_slot_unavailable')
    return
  }
  if (claim?.error) {
    logEvent(logger, 'warn', 'reminder_prune_slot_unavailable')
    return
  }
  if (claim?.data !== true) return

  try {
    const prune = await supabase.rpc('endo_prune_patient_reminder_history')
    if (prune?.error) logEvent(logger, 'warn', 'reminder_history_prune_failed')
    else logEvent(logger, 'info', 'reminder_history_pruned')
  } catch {
    logEvent(logger, 'warn', 'reminder_history_prune_failed')
  }
}

async function sendOne(supabase, webPush, delivery, vapidDetails, logger) {
  const deliveryId = delivery?.delivery_id
  let result = 'failed'
  let responseStatus = null

  if (isAllowedPushEndpoint(delivery?.endpoint)) {
    const subscription = {
      endpoint: delivery.endpoint,
      keys: { p256dh: delivery.p256dh, auth: delivery.auth_secret },
    }
    try {
      const response = await webPush.sendNotification(subscription, PUSH_MESSAGE, {
        TTL: 3600,
        urgency: 'normal',
        timeout: 10_000,
        vapidDetails,
      })
      responseStatus = numericStatus(response?.statusCode)
      result = deliveryResultForStatus(responseStatus)
    } catch (error) {
      responseStatus = statusFromError(error)
      result = deliveryResultForStatus(responseStatus)
    }
  }

  try {
    const finished = await supabase.rpc('endo_finish_patient_reminder_delivery_v2', {
      p_delivery_id: deliveryId,
      p_result: result,
      p_response_status: responseStatus,
    })
    if (isRevokedDeliveryRace(finished?.error)) {
      logEvent(logger, 'info', 'reminder_delivery_revoked_during_send')
      return { result, race: true, finishError: false }
    }
    if (finished?.error) {
      logEvent(logger, 'error', 'reminder_delivery_finish_failed')
      return { result, race: false, finishError: true }
    }
    return { result, race: false, finishError: false }
  } catch {
    logEvent(logger, 'error', 'reminder_delivery_finish_failed')
    return { result, race: false, finishError: true }
  }
}

async function mapConcurrent(items, limit, callback) {
  const results = new Array(items.length)
  let nextIndex = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex
      nextIndex += 1
      results[index] = await callback(items[index])
    }
  })
  await Promise.all(workers)
  return results
}

export function createReminderDispatchHandler({
  supabase,
  webPush,
  env = {},
  logger = console,
  now = () => new Date(),
}) {
  return async function handleReminderDispatch(request) {
    if (request.method !== 'POST') return jsonResponse(405, { error: 'method_not_allowed' })
    const suppliedTimestamp = request.headers.get(DISPATCH_TIMESTAMP_HEADER) ?? ''
    const suppliedSignature = request.headers.get(DISPATCH_SIGNATURE_HEADER) ?? ''
    const timestamp = new Date(now())
    if (!isDispatchTimestampInWindow(suppliedTimestamp, timestamp))
      return jsonResponse(401, { error: 'unauthorized' })
    if (!/^[a-f0-9]{64}$/.test(suppliedSignature))
      return jsonResponse(401, { error: 'unauthorized' })

    let tokenResponse
    try {
      tokenResponse = await supabase.rpc('endo_reminder_dispatch_token')
    } catch {
      logEvent(logger, 'error', 'reminder_dispatch_auth_unavailable')
      return jsonResponse(503, { error: 'temporarily_unavailable' })
    }
    if (
      tokenResponse?.error ||
      typeof tokenResponse?.data !== 'string' ||
      !tokenResponse.data
    ) {
      logEvent(logger, 'error', 'reminder_dispatch_auth_unavailable')
      return jsonResponse(503, { error: 'temporarily_unavailable' })
    }
    if (!await verifyDispatchSignature(
      suppliedSignature,
      tokenResponse.data,
      suppliedTimestamp,
      timestamp,
    ))
      return jsonResponse(401, { error: 'unauthorized' })

    await runDailyPrune(supabase, timestamp, logger)

    let credentialsResponse
    try {
      credentialsResponse = await supabase.rpc('endo_reminder_vapid_credentials')
    } catch {
      logEvent(logger, 'error', 'reminder_vapid_credentials_unavailable')
      return jsonResponse(503, { error: 'temporarily_unavailable' })
    }
    const credentials = credentialsResponse?.data
    if (credentialsResponse?.error
        || typeof credentials?.publicKey !== 'string'
        || typeof credentials?.privateKey !== 'string') {
      logEvent(logger, 'error', 'reminder_vapid_credentials_unavailable')
      return jsonResponse(503, { error: 'temporarily_unavailable' })
    }

    let claimResponse
    try {
      claimResponse = await supabase.rpc('endo_claim_due_patient_reminder_deliveries_v2', {
        p_limit: MAX_BATCH,
      })
    } catch {
      logEvent(logger, 'error', 'reminder_delivery_claim_failed')
      return jsonResponse(503, { error: 'temporarily_unavailable' })
    }
    if (claimResponse?.error || !Array.isArray(claimResponse?.data)) {
      logEvent(logger, 'error', 'reminder_delivery_claim_failed')
      return jsonResponse(503, { error: 'temporarily_unavailable' })
    }

    const deliveries = claimResponse.data.slice(0, MAX_BATCH)
    const vapidDetails = {
      subject: env.VAPID_SUBJECT || 'https://endoplus.vercel.app',
      publicKey: credentials.publicKey,
      privateKey: credentials.privateKey,
    }
    const outcomes = await mapConcurrent(
      deliveries,
      SEND_CONCURRENCY,
      (delivery) => sendOne(supabase, webPush, delivery, vapidDetails, logger),
    )
    const summary = outcomes.reduce((counts, outcome) => {
      counts[outcome.result] += 1
      if (outcome.race) counts.revokedDuringSend += 1
      if (outcome.finishError) counts.finishErrors += 1
      return counts
    }, { sent: 0, failed: 0, expired: 0, revokedDuringSend: 0, finishErrors: 0 })

    logEvent(logger, 'info', 'reminder_dispatch_completed')
    return jsonResponse(summary.finishErrors ? 503 : 200, {
      accepted: true,
      claimed: deliveries.length,
      ...summary,
    })
  }
}
