import { heightBounds } from './anthropometry.js'

export const habitDefinitions = [
  {
    id: 'sleep',
    title: 'Rotina de sono',
    icon: 'MoonStar',
    time: 'Registrar o cuidado com seu sono',
  },
  {
    id: 'nutrition',
    title: 'Alimentação',
    icon: 'Apple',
    time: 'Registrar suas escolhas do dia',
  },
  {
    id: 'movement',
    title: 'Movimento',
    icon: 'Activity',
    time: 'Registrar sua atividade do dia',
  },
  {
    id: 'wellbeing',
    title: 'Bem-estar',
    icon: 'HeartPulse',
    time: 'Reservar um momento para você',
  },
]

export function localDate(date = new Date()) {
  return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function dateBefore(days, now = new Date()) {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12)
  date.setDate(date.getDate() - days)
  return localDate(date)
}

export function validateDate(value, today = localDate()) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    throw new Error('Escolha uma data válida.')
  const date = new Date(`${value}T12:00:00`)
  if (
    !Number.isFinite(date.getTime()) ||
    localDate(date) !== value ||
    value > today
  )
    throw new Error('Escolha uma data válida, até hoje.')
  return value
}

const numericFields = {
  weight_kg: [0.1, 800, 'Peso'],
  waist_cm: [1, 500, 'Cintura'],
  sleep_minutes: [0, 1440, 'Sono', true],
  activity_minutes: [0, 1440, 'Atividade', true],
  water_liters: [0, 30, 'Água'],
  mood_score: [1, 10, 'Bem-estar', true],
}

export function optionalNumber(value, min, max, label, integer = false) {
  if (
    value === null ||
    value === undefined ||
    (typeof value === 'string' && value.trim() === '')
  )
    return null
  if (!['number', 'string'].includes(typeof value))
    throw new Error(`${label}: valor inválido.`)
  const number = Number(
    typeof value === 'string' ? value.trim().replace(',', '.') : value,
  )
  if (
    !Number.isFinite(number) ||
    number < min ||
    number > max ||
    (integer && !Number.isInteger(number))
  )
    throw new Error(`${label}: informe um valor entre ${min} e ${max}.`)
  return number
}

export function validateEntry(values) {
  const result = {
    entry_date: validateDate(values.entry_date),
    height_cm: optionalNumber(
      values.height_cm,
      heightBounds.min,
      heightBounds.max,
      'Altura',
    ),
  }
  for (const [key, limits] of Object.entries(numericFields))
    result[key] = optionalNumber(values[key], ...limits)
  if (!Object.keys(numericFields).some((key) => result[key] !== null))
    throw new Error('Preencha pelo menos um registro.')
  return result
}

export const sexOptions = [
  { value: 'female', label: 'Feminino' },
  { value: 'male', label: 'Masculino' },
  { value: 'intersex', label: 'Intersexo' },
  { value: 'not_informed', label: 'Prefiro não informar' },
]

export function validatePersonalDetails(values, today = localDate()) {
  const birthDate =
    typeof values.birth_date === 'string'
      ? values.birth_date.trim()
      : values.birth_date
  let birth_date = null
  if (birthDate !== null && birthDate !== undefined && birthDate !== '') {
    try {
      birth_date = validateDate(birthDate, today)
      if (birth_date < '0001-01-01') throw new Error('Invalid year')
    } catch {
      throw new Error('Data de nascimento: informe uma data válida, até hoje.')
    }
  }
  const sex = values.sex === '' || values.sex == null ? null : values.sex
  if (sex !== null && !sexOptions.some((option) => option.value === sex))
    throw new Error('Sexo: selecione uma das opções disponíveis.')
  return { birth_date, sex }
}

export function validateProfile(values) {
  const fullName =
    typeof values.full_name === 'string' ? values.full_name.trim() : ''
  if (!fullName || fullName.length > 100)
    throw new Error('Informe seu nome, com até 100 caracteres.')
  return {
    full_name: fullName,
    ...validatePersonalDetails(values),
    height_cm: optionalNumber(
      values.height_cm,
      heightBounds.min,
      heightBounds.max,
      'Altura',
    ),
    goal_weight: optionalNumber(values.goal_weight, 0.1, 800, 'Meta de peso'),
    weekly_exercise_goal: optionalNumber(
      values.weekly_exercise_goal,
      0,
      10080,
      'Meta de movimento',
      true,
    ),
    sleep_goal_hours: optionalNumber(
      values.sleep_goal_hours,
      0,
      24,
      'Meta de sono',
    ),
  }
}

export function initials(name = '') {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0] ?? '')
      .join('')
      .toUpperCase() || 'P'
  )
}

export function formatNumber(value, suffix = '') {
  return value === null || value === undefined
    ? 'Sem registro'
    : `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(value)}${suffix}`
}

export function formatDayCount(value) {
  return `${value} ${value === 1 ? 'dia' : 'dias'}`
}

export function formatSleepDuration(minutes) {
  const value = Number(minutes)
  if (!Number.isFinite(value) || value <= 0) return 'Sem registro'

  const wholeMinutes = Math.floor(value)
  const hours = Math.floor(wholeMinutes / 60)
  const remainingMinutes = wholeMinutes % 60
  if (hours && remainingMinutes) return `${hours} h ${remainingMinutes} min`
  if (hours) return `${hours} h`
  return `${remainingMinutes} min`
}

export function formatDate(value) {
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: 'short',
  }).format(new Date(`${value}T12:00:00`))
}

export function habitsForDate(logs, date, entries = []) {
  const entry = entries.find((value) => value.entry_date === date)
  return habitDefinitions.map((habit) => {
    const value = Number(
      habit.id === 'sleep'
        ? entry?.sleep_minutes
        : habit.id === 'movement'
          ? entry?.activity_minutes
          : 0,
    )
    const automatic = Number.isFinite(value) && value > 0
    return {
      ...habit,
      automatic,
      done:
        automatic ||
        logs.some(
          (log) =>
            log.logged_at === date &&
            log.habit_key === habit.id &&
            Number(log.value) > 0,
        ),
    }
  })
}

export function habitGoalAssessment(habitId, date, entries = [], profile = {}) {
  if (habitId !== 'sleep') return null

  const goalHours = optionalMetric(profile?.sleep_goal_hours)
  if (goalHours === null || goalHours <= 0) return null

  const entry = entries.find((value) => value.entry_date === date)
  const minutes = optionalMetric(entry?.sleep_minutes)
  if (minutes === null || minutes <= 0)
    return {
      state: 'unavailable',
      label: 'Meta pessoal não avaliada',
      detail: 'Sem registro de sono neste dia.',
    }

  const reached = minutes >= goalHours * 60
  return {
    state: reached ? 'reached' : 'below',
    label: reached ? 'Alcançou o objetivo' : 'Abaixo do objetivo pessoal',
    detail: `${formatSleepDuration(minutes)} registrados; meta: ${formatNumber(goalHours, ' h')}.`,
  }
}

export function weeklyHabitProgress(logs, now = new Date(), entries = []) {
  return Array.from({ length: 7 }, (_, index) => {
    const date = dateBefore(6 - index, now)
    const completed = habitsForDate(logs, date, entries).filter(
      (habit) => habit.done,
    ).length
    return {
      day: formatDate(date),
      value: Math.round((completed / habitDefinitions.length) * 100),
    }
  })
}

function optionalMetric(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

export function weeklyPatientSummary(
  entries = [],
  logs = [],
  profile = {},
  now = new Date(),
) {
  const today = localDate(now)
  const start = dateBefore(6, now)
  const dates = Array.from({ length: 7 }, (_, index) => dateBefore(6 - index, now))
  const entriesByDate = new Map(
    entries
      .filter((entry) => entry.entry_date >= start && entry.entry_date <= today)
      .map((entry) => [entry.entry_date, entry]),
  )
  const weeklyEntries = [...entriesByDate.values()]
  const sleepRecords = dates
    .map((date) => entriesByDate.get(date))
    .filter((entry) => optionalMetric(entry?.sleep_minutes) > 0)
    .map((entry) => optionalMetric(entry.sleep_minutes))
  const movementRecords = dates
    .map((date) => entriesByDate.get(date))
    .map((entry) => optionalMetric(entry?.activity_minutes))
    .filter((value) => value !== null)
  const sleepGoalHours = optionalMetric(profile?.sleep_goal_hours)
  const movementGoalMinutes = optionalMetric(profile?.weekly_exercise_goal)
  const movementMinutes = movementRecords.reduce((sum, value) => sum + value, 0)
  const movementStatus =
    movementGoalMinutes === null
      ? 'no-goal'
      : movementRecords.length === 0
        ? 'no-data'
        : movementMinutes >= movementGoalMinutes
          ? 'met'
          : movementRecords.length === dates.length
            ? 'not-met'
            : 'incomplete'

  return {
    daysWithEntries: entriesByDate.size,
    habitMarkedDays: dates.filter((date) =>
      habitsForDate(logs, date, weeklyEntries).some((habit) => habit.done),
    ).length,
    sleep: {
      daysRecorded: sleepRecords.length,
      goalHours: sleepGoalHours,
      daysWithinGoal:
        sleepGoalHours === null
          ? null
          : sleepRecords.filter((minutes) => minutes >= sleepGoalHours * 60)
              .length,
    },
    movement: {
      daysRecorded: movementRecords.length,
      minutesRecorded: movementMinutes,
      goalMinutes: movementGoalMinutes,
      status: movementStatus,
    },
  }
}
