import test from 'node:test'
import assert from 'node:assert/strict'
import {
  firstWeekdayOnOrAfter,
  isWithinReminderDeliveryWindow,
  isQuietTime,
  localDateTime,
  nextReminder,
  resolveZonedDateTime,
  validateReminderSchedule,
} from '../src/lib/reminderSchedule.js'

const schedule = (overrides = {}) => ({
  frequency: 'daily',
  weekday: null,
  reminderTime: '20:00',
  timeZone: 'America/Sao_Paulo',
  quiet: { enabled: true, start: '22:00', end: '07:00' },
  activatedLocalDate: null,
  ...overrides,
})

test('quiet hours cross midnight with half-open boundaries', () => {
  const quiet = { enabled: true, start: '22:00', end: '07:00' }
  for (const time of ['22:00', '23:59', '00:00', '06:59'])
    assert.equal(isQuietTime(time, quiet), true)
  for (const time of ['07:00', '21:59'])
    assert.equal(isQuietTime(time, quiet), false)
  assert.equal(
    isQuietTime('13:00', { enabled: true, start: '12:00', end: '14:00' }),
    true,
  )
  assert.equal(
    isQuietTime('23:00', { enabled: false, start: '22:00', end: '07:00' }),
    false,
  )
})

test('schedule validation enforces one frequency, weekday rules and quiet hours', () => {
  assert.equal(validateReminderSchedule(schedule()).weekday, null)
  const noQuietHours = validateReminderSchedule(
    schedule({ reminderTime: '23:00', quiet: { enabled: false, start: '22:00', end: '07:00' } }),
  )
  assert.equal(noQuietHours.quiet.enabled, false)
  assert.throws(
    () => validateReminderSchedule(schedule({ reminderTime: '23:00' })),
    /silêncio/,
  )
  assert.throws(
    () => validateReminderSchedule(schedule({ frequency: 'daily', weekday: 2 })),
    /diária/,
  )
  assert.throws(
    () => validateReminderSchedule(schedule({ frequency: 'weekly', weekday: 7 })),
    /dia da semana/,
  )
  assert.throws(
    () =>
      validateReminderSchedule(
        schedule({ frequency: 'fortnightly', weekday: 5 }),
      ),
    /data válida/,
  )
  assert.throws(
    () =>
      validateReminderSchedule(
        schedule({ quiet: { enabled: true, start: '22:00', end: '22:00' } }),
      ),
    /diferentes/,
  )
})

test('daily and weekly schedules return the next local occurrence', () => {
  const before = nextReminder(
    schedule(),
    new Date('2026-12-06T15:00:00.000Z'),
  )
  assert.equal(before.localDate, '2026-12-06')
  assert.equal(before.time, '20:00')
  assert.equal(before.scheduledAt, '2026-12-06T23:00:00.000Z')

  const after = nextReminder(
    schedule(),
    new Date('2026-12-07T00:15:00.000Z'),
  )
  assert.equal(after.localDate, '2026-12-07')
  assert.equal(after.scheduledAt, '2026-12-07T23:00:00.000Z')

  const weekly = nextReminder(
    schedule({ frequency: 'weekly', weekday: 1 }),
    new Date('2026-12-06T23:00:00.000Z'),
  )
  assert.equal(weekly.localDate, '2026-12-07')
  assert.equal(weekly.time, '20:00')
})

test('weekly reminder skips the selected day after its chosen time', () => {
  const next = nextReminder(
    schedule({ frequency: 'weekly', weekday: 1 }),
    new Date('2026-12-08T00:15:00.000Z'),
  )
  assert.equal(next.localDate, '2026-12-14')
})

test('fortnightly reminder anchors to the first chosen weekday on or after activation', () => {
  assert.equal(firstWeekdayOnOrAfter('2026-12-01', 5), '2026-12-04')
  assert.equal(firstWeekdayOnOrAfter('2026-12-05', 5), '2026-12-11')

  const fortnightly = schedule({
    frequency: 'fortnightly',
    weekday: 5,
    activatedLocalDate: '2026-12-01',
  })
  assert.equal(
    nextReminder(fortnightly, new Date('2026-12-02T12:00:00.000Z')).localDate,
    '2026-12-04',
  )
  assert.equal(
    nextReminder(fortnightly, new Date('2026-12-05T12:00:00.000Z')).localDate,
    '2026-12-18',
  )
  assert.equal(
    nextReminder(fortnightly, new Date('2026-12-04T23:01:00.000Z')).localDate,
    '2026-12-18',
  )
})

test('IANA daylight-saving transitions resolve wall-clock times predictably', () => {
  assert.deepEqual(
    localDateTime(new Date('2026-03-08T06:30:00.000Z'), 'America/New_York'),
    { date: '2026-03-08', time: '01:30', second: 0, weekday: 0 },
  )
  assert.equal(
    localDateTime(new Date('2026-03-08T07:30:00.000Z'), 'America/New_York').time,
    '03:30',
  )
  assert.equal(
    resolveZonedDateTime('2026-03-08', '02:30', 'America/New_York'),
    '2026-03-08T07:00:00.000Z',
  )
  assert.equal(
    resolveZonedDateTime('2026-11-01', '01:30', 'America/New_York'),
    '2026-11-01T05:30:00.000Z',
  )
})

test('delivery retries stop at the two-hour deadline', () => {
  const scheduled = '2026-12-06T23:00:00.000Z'
  assert.equal(
    isWithinReminderDeliveryWindow(scheduled, '2026-12-06T22:59:59.999Z'),
    false,
  )
  assert.equal(
    isWithinReminderDeliveryWindow(scheduled, '2026-12-06T23:00:00.000Z'),
    true,
  )
  assert.equal(
    isWithinReminderDeliveryWindow(scheduled, '2026-12-07T00:59:59.999Z'),
    true,
  )
  assert.equal(
    isWithinReminderDeliveryWindow(scheduled, '2026-12-07T01:00:00.000Z'),
    false,
  )
})

