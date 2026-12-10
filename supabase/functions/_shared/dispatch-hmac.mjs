const DISPATCH_SIGNATURE_PREFIX = 'endo-reminder-dispatch-v2:'
const DISPATCH_MINUTE_MS = 60_000
const DISPATCH_CLOCK_SKEW_MINUTES = 1

export function isDispatchTimestampInWindow(value, now = new Date()) {
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,10})$/.test(value))
    return false
  const timestamp = Number(value)
  const instant = now instanceof Date ? now.getTime() : new Date(now).getTime()
  if (!Number.isSafeInteger(timestamp) || !Number.isFinite(instant)) return false
  const currentMinute = Math.floor(instant / DISPATCH_MINUTE_MS)
  return Math.abs(timestamp - currentMinute) <= DISPATCH_CLOCK_SKEW_MINUTES
}

export async function createDispatchSignature(secret, timestamp) {
  if (
    typeof secret !== 'string' ||
    !secret ||
    typeof timestamp !== 'string' ||
    !/^(0|[1-9]\d{0,10})$/.test(timestamp)
  )
    throw new Error('Invalid dispatch signature input.')
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(`${DISPATCH_SIGNATURE_PREFIX}${timestamp}`),
  )
  return [...new Uint8Array(signature)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

export function constantTimeHexMatch(supplied, expected) {
  if (
    typeof supplied !== 'string' ||
    typeof expected !== 'string' ||
    !/^[a-f0-9]{64}$/.test(supplied) ||
    !/^[a-f0-9]{64}$/.test(expected)
  )
    return false
  let mismatch = 0
  for (let index = 0; index < supplied.length; index += 1)
    mismatch |= supplied.charCodeAt(index) ^ expected.charCodeAt(index)
  return mismatch === 0
}

export async function verifyDispatchSignature(
  signature,
  secret,
  timestamp,
  now = new Date(),
) {
  if (
    typeof secret !== 'string' ||
    !secret ||
    !isDispatchTimestampInWindow(timestamp, now) ||
    typeof signature !== 'string' ||
    !/^[a-f0-9]{64}$/.test(signature)
  )
    return false
  const expected = await createDispatchSignature(secret, timestamp)
  return constantTimeHexMatch(signature, expected)
}
