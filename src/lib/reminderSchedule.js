const timePattern = /^([01]\d|2[0-3]):([0-5]\d)$/
const datePattern = /^\d{4}-\d{2}-\d{2}$/
export const reminderDeliveryWindowMs = 2 * 60 * 60 * 1000

function parseTime(value) {
  const match = typeof value === 'string' ? timePattern.exec(value) : null
  if (!match) throw new Error('Informe um horário válido.')
  return Number(match[1]) * 60 + Number(match[2])
}

function parseDate(value) {
  if (typeof value !== 'string' || !datePattern.test(value))
    throw new Error('Informe uma data válida.')
  const date = new Date(`${value}T12:00:00.000Z`)
  if (date.toISOString().slice(0, 10) !== value)
    throw new Error('Informe uma data válida.')
  return date
}

function dateText(date) {
  return date.toISOString().slice(0, 10)
}

function addDays(value, count) {
  const date = parseDate(value)
  date.setUTCDate(date.getUTCDate() + count)
  return dateText(date)
}

function daysBetween(from, to) {
  return (parseDate(to).getTime() - parseDate(from).getTime()) / 86400000
}

function weekdayOf(value) {
  return parseDate(value).getUTCDay()
}

export function validReminderTimeZone(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 80)
    return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: value })
    return true
  } catch {
    return false
  }
}

export function localDateTime(instant, timeZone) {
  const date = instant instanceof Date ? instant : new Date(instant)
  if (!Number.isFinite(date.getTime()) || !validReminderTimeZone(timeZone))
    throw new Error('Confira a data e o fuso horário.')

  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(date)
      .filter(({ type }) => type !== 'literal')
      .map(({ type, value }) => [type, value]),
  )

  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
    second: Number(parts.second),
    weekday: weekdayOf(`${parts.year}-${parts.month}-${parts.day}`),
  }
}

export function isQuietTime(time, quiet) {
  if (quiet?.enabled === false) return false
  const value = parseTime(time)
  const start = parseTime(quiet?.start)
  const end = parseTime(quiet?.end)
  if (start === end) throw new Error('O período de silêncio deve ter duração.')
  return start < end
    ? value >= start && value < end
    : value >= start || value < end
}

export function firstWeekdayOnOrAfter(date, weekday) {
  const parsed = parseDate(date)
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6)
    throw new Error('Selecione um dia da semana válido.')
  return addDays(date, (weekday - parsed.getUTCDay() + 7) % 7)
}

export function validateReminderSchedule(schedule) {
  if (!schedule || typeof schedule !== 'object')
    throw new Error('Confira a programação do lembrete.')
  const { frequency, reminderTime, timeZone, quiet } = schedule
  if (!['daily', 'weekly', 'fortnightly'].includes(frequency))
    throw new Error('Selecione uma frequência válida.')
  parseTime(reminderTime)
  if (!validReminderTimeZone(timeZone))
    throw new Error('Selecione um fuso horário válido.')
  if (!quiet || typeof quiet !== 'object')
    throw new Error('Confira o período de silêncio.')
  if (typeof quiet.enabled !== 'boolean')
    throw new Error('Informe se o período de silêncio está ativo.')
  parseTime(quiet.start)
  parseTime(quiet.end)
  if (quiet.enabled && quiet.start === quiet.end)
    throw new Error('O início e o fim do silêncio devem ser diferentes.')
  if (frequency === 'daily' && schedule.weekday != null)
    throw new Error('A frequência diária não usa dia da semana.')
  if (
    frequency !== 'daily' &&
    (!Number.isInteger(schedule.weekday) ||
      schedule.weekday < 0 ||
      schedule.weekday > 6)
  )
    throw new Error('Selecione um dia da semana válido.')
  if (frequency === 'fortnightly') parseDate(schedule.activatedLocalDate)
  if (quiet.enabled && isQuietTime(reminderTime, quiet))
    throw new Error('Escolha um horário fora do período de silêncio.')
  return {
    frequency,
    weekday: frequency === 'daily' ? null : schedule.weekday,
    reminderTime,
    timeZone,
    quiet: { enabled: quiet.enabled, start: quiet.start, end: quiet.end },
    activatedLocalDate: schedule.activatedLocalDate ?? null,
  }
}

function wallClockMs(date, time) {
  const [year, month, day] = date.split('-').map(Number)
  const [hour, minute] = time.split(':').map(Number)
  return Date.UTC(year, month - 1, day, hour, minute)
}

function utcWallText(instant) {
  const date = new Date(instant)
  return {
    date: `${date.getUTCFullYear().toString().padStart(4, '0')}-${(date.getUTCMonth() + 1).toString().padStart(2, '0')}-${date.getUTCDate().toString().padStart(2, '0')}`,
    time: `${date.getUTCHours().toString().padStart(2, '0')}:${date.getUTCMinutes().toString().padStart(2, '0')}`,
  }
}

function exactInstantsForWallTime(date, time, timeZone) {
  const wall = wallClockMs(date, time)
  const offsets = new Set()
  for (const hours of [-48, -36, -24, -12, 0, 12, 24, 36, 48]) {
    const sample = new Date(wall + hours * 3600000)
    const local = localDateTime(sample, timeZone)
    const represented = wallClockMs(local.date, local.time) + local.second * 1000
    offsets.add(Math.round((represented - sample.getTime()) / 60000))
  }

  return [...offsets]
    .map((offset) => new Date(wall - offset * 60000))
    .filter((candidate) => {
      const local = localDateTime(candidate, timeZone)
      return local.date === date && local.time === time
    })
    .sort((left, right) => left - right)
}

export function resolveZonedDateTime(date, time, timeZone) {
  parseDate(date)
  parseTime(time)
  if (!validReminderTimeZone(timeZone))
    throw new Error('Selecione um fuso horário válido.')

  const exact = exactInstantsForWallTime(date, time, timeZone)
  if (exact.length) return exact[0].toISOString()

  // If daylight-saving time skips a wall-clock minute, use the first valid minute after the gap.
  const wall = wallClockMs(date, time)
  for (let minute = 1; minute <= 2880; minute += 1) {
    const nextWall = utcWallText(wall + minute * 60000)
    const candidates = exactInstantsForWallTime(
      nextWall.date,
      nextWall.time,
      timeZone,
    )
    if (candidates.length) return candidates[0].toISOString()
  }
  throw new Error('Não foi possível resolver o horário nesse fuso.')
}

export function isWithinReminderDeliveryWindow(scheduledAt, now = new Date()) {
  const scheduled = new Date(scheduledAt).getTime()
  const current = now instanceof Date ? now.getTime() : new Date(now).getTime()
  return (
    Number.isFinite(scheduled) &&
    Number.isFinite(current) &&
    current >= scheduled &&
    current < scheduled + reminderDeliveryWindowMs
  )
}

export function nextReminder(schedule, now = new Date()) {
  const value = validateReminderSchedule(schedule)
  const current = now instanceof Date ? now : new Date(now)
  if (!Number.isFinite(current.getTime()))
    throw new Error('Informe uma data atual válida.')

  const today = localDateTime(current, value.timeZone).date
  let candidate

  if (value.frequency === 'daily') {
    candidate = today
  } else if (value.frequency === 'weekly') {
    candidate = firstWeekdayOnOrAfter(today, value.weekday)
  } else {
    const anchor = firstWeekdayOnOrAfter(
      value.activatedLocalDate,
      value.weekday,
    )
    const daysSinceAnchor = daysBetween(anchor, today)
    const cycles = Math.max(0, Math.ceil(daysSinceAnchor / 14))
    candidate = addDays(anchor, cycles * 14)
  }

  const interval = value.frequency === 'daily' ? 1 : value.frequency === 'weekly' ? 7 : 14
  let scheduledAt = resolveZonedDateTime(
    candidate,
    value.reminderTime,
    value.timeZone,
  )
  while (candidate < today || new Date(scheduledAt) <= current) {
    candidate = addDays(candidate, interval)
    scheduledAt = resolveZonedDateTime(
      candidate,
      value.reminderTime,
      value.timeZone,
    )
  }

  return {
    localDate: candidate,
    time: localDateTime(scheduledAt, value.timeZone).time,
    configuredTime: value.reminderTime,
    timeZone: value.timeZone,
    scheduledAt,
  }
}
