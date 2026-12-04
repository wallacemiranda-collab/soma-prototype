const DAY_MS = 24 * 60 * 60 * 1000
const SUMMARY_DAYS = 30
const MIN_COMPARISON_DAYS = 7

function dayNumber(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return null
  const timestamp = Date.parse(`${value}T00:00:00.000Z`)
  if (!Number.isFinite(timestamp)) return null
  return new Date(timestamp).toISOString().slice(0, 10) === value
    ? timestamp / DAY_MS
    : null
}

function numericValue(value) {
  if (value === null || value === undefined) return null
  if (typeof value === 'string' && !value.trim()) return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function summarizeMeasure(entries, key, todayIndex) {
  const history = entries
    .map((entry) => ({
      date: entry.entry_date,
      day: dayNumber(entry.entry_date),
      value: numericValue(entry[key]),
    }))
    .filter((entry) => entry.day !== null && entry.day <= todayIndex && entry.value !== null)

  if (!history.length) return { hasMeasurement: false, delta: null, baselineDate: null }

  const windowStart = todayIndex - (SUMMARY_DAYS - 1)
  const recent = history
    .filter((entry) => entry.day >= windowStart)
    .sort((a, b) => a.day - b.day)
  if (!recent.length)
    return { hasMeasurement: false, delta: null, baselineDate: null }

  const first = recent[0]
  const latest = recent.at(-1)
  if (!first || !latest || latest.day - first.day < MIN_COMPARISON_DAYS)
    return { hasMeasurement: true, delta: null, baselineDate: null }

  return {
    hasMeasurement: true,
    delta: latest.value - first.value,
    baselineDate: first.date,
  }
}

export function summarizeDoctorPatient(entries, today) {
  const rows = Array.isArray(entries) ? entries : []
  const todayIndex = dayNumber(today)
  if (todayIndex === null) throw new Error('Data de referência inválida.')

  const datedRows = rows
    .map((entry) => ({ date: entry.entry_date, day: dayNumber(entry.entry_date) }))
    .filter((entry) => entry.day !== null && entry.day <= todayIndex)
  const latestRecord = datedRows.reduce(
    (latest, entry) => (latest === null || entry.day > latest.day ? entry : latest),
    null,
  )
  const startOfWindow = todayIndex - (SUMMARY_DAYS - 1)
  const recordsInWindow = new Set(
    datedRows
      .filter((entry) => entry.day >= startOfWindow)
      .map((entry) => entry.date),
  )

  return {
    lastRecordDaysAgo: latestRecord ? todayIndex - latestRecord.day : null,
    recordsLast30Days: recordsInWindow.size,
    weight: summarizeMeasure(rows, 'weight_kg', todayIndex),
    waist: summarizeMeasure(rows, 'waist_cm', todayIndex),
  }
}

export function formatSummaryDate(value) {
  const timestamp = dayNumber(value)
  if (timestamp === null) return ''
  const date = new Date(timestamp * DAY_MS)
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    timeZone: 'UTC',
  }).format(date)
}

export function formatSummaryDelta(value) {
  const rounded = Number(Math.abs(value).toFixed(1))
  const formatted = new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(rounded)
  if (rounded === 0) return formatted
  return `${value < 0 ? '\u2212' : '+'}${formatted}`
}
