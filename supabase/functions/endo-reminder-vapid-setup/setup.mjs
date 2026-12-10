import {
  isDispatchTimestampInWindow,
  verifyDispatchSignature,
} from '../_shared/dispatch-hmac.mjs'

const TIMESTAMP_HEADER = 'x-endo-dispatch-ts'
const SIGNATURE_HEADER = 'x-endo-dispatch-sig'

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

function logEvent(logger, method, event) {
  if (typeof logger?.[method] === 'function') logger[method](event)
}

function base64Url(bytes) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

export async function generateVapidKeyPair(cryptoProvider = globalThis.crypto) {
  const pair = await cryptoProvider.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  )
  const publicBytes = new Uint8Array(await cryptoProvider.subtle.exportKey('raw', pair.publicKey))
  const privateJwk = await cryptoProvider.subtle.exportKey('jwk', pair.privateKey)

  if (publicBytes.length !== 65 || publicBytes[0] !== 4 || !privateJwk.d)
    throw new Error('Generated VAPID key has an invalid format.')

  const publicKey = base64Url(publicBytes)
  const privateKey = privateJwk.d
  if (!/^[A-Za-z0-9_-]{87}$/.test(publicKey) || !/^[A-Za-z0-9_-]{43}$/.test(privateKey))
    throw new Error('Generated VAPID key has an invalid encoding.')

  return { publicKey, privateKey }
}

export function createVapidSetupHandler({
  supabase,
  cryptoProvider = globalThis.crypto,
  logger = console,
  now = () => new Date(),
}) {
  return async function handleVapidSetup(request) {
    if (request.method !== 'POST') return jsonResponse(405, { error: 'method_not_allowed' })

    const timestamp = request.headers.get(TIMESTAMP_HEADER) ?? ''
    const signature = request.headers.get(SIGNATURE_HEADER) ?? ''
    const requestTime = new Date(now())
    if (
      !isDispatchTimestampInWindow(timestamp, requestTime) ||
      !/^[a-f0-9]{64}$/.test(signature)
    )
      return jsonResponse(401, { error: 'unauthorized' })

    let tokenResponse
    try {
      tokenResponse = await supabase.rpc('endo_reminder_dispatch_token')
    } catch {
      logEvent(logger, 'error', 'reminder_vapid_setup_auth_unavailable')
      return jsonResponse(503, { error: 'temporarily_unavailable' })
    }
    if (
      tokenResponse?.error ||
      typeof tokenResponse?.data !== 'string' ||
      !tokenResponse.data
    ) {
      logEvent(logger, 'error', 'reminder_vapid_setup_auth_unavailable')
      return jsonResponse(503, { error: 'temporarily_unavailable' })
    }

    let authorized = false
    try {
      authorized = await verifyDispatchSignature(
        signature,
        tokenResponse.data,
        timestamp,
        requestTime,
      )
    } catch {
      logEvent(logger, 'error', 'reminder_vapid_setup_auth_unavailable')
      return jsonResponse(503, { error: 'temporarily_unavailable' })
    }
    if (!authorized) return jsonResponse(401, { error: 'unauthorized' })

    try {
      const keys = await generateVapidKeyPair(cryptoProvider)
      const stored = await supabase.rpc('endo_store_reminder_vapid_keys', {
        p_public: keys.publicKey,
        p_private: keys.privateKey,
      })
      if (stored?.error) {
        if (stored.error.code === '55000' || stored.error.code === '23505')
          return jsonResponse(409, { error: 'setup_already_completed' })
        logEvent(logger, 'error', 'reminder_vapid_setup_storage_failed')
        return jsonResponse(503, { error: 'temporarily_unavailable' })
      }

      logEvent(logger, 'info', 'reminder_vapid_setup_completed')
      return jsonResponse(200, { publicKey: keys.publicKey })
    } catch {
      logEvent(logger, 'error', 'reminder_vapid_setup_failed')
      return jsonResponse(503, { error: 'temporarily_unavailable' })
    }
  }
}
