import {
  reminderPushConsentVersion,
  reminderScheduleConsentVersion,
  remindersHomologationEnabled,
  remindersProductionEnabled,
} from '../config/reminderPush.js'
import { supabase } from '../lib/supabaseClient.js'
import { canManagePatientReminders } from '../lib/patientReminderAccess.js'
import {
  localDateTime,
  validReminderTimeZone,
  validateReminderSchedule,
} from '../lib/reminderSchedule.js'

function requirePatient(user, isDemo = false) {
  if (
    !supabase ||
    !canManagePatientReminders({
      homologationEnabled: remindersHomologationEnabled,
      productionEnabled: remindersProductionEnabled,
      isDemo,
      user,
    })
  )
    throw new Error('Esta área não está disponível para esta conta.')
}

function timeValue(value, fallback) {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d/.test(value)
    ? value.slice(0, 5)
    : fallback
}

export function emptyPatientReminderSchedule(timeZone) {
  const detected = validReminderTimeZone(timeZone)
    ? timeZone
    : 'America/Sao_Paulo'
  return {
    enabled: false,
    frequency: 'daily',
    weekday: null,
    reminderTime: '20:00',
    timeZone: detected,
    quiet: { enabled: true, start: '22:00', end: '07:00' },
    activatedLocalDate: null,
    consentAccepted: false,
  }
}

function mapSchedule(row, timeZone) {
  if (!row) return emptyPatientReminderSchedule(timeZone)
  const consentAccepted = Boolean(
    row.enabled && row.consented_at && !row.consent_revoked_at,
  )
  return {
    enabled: consentAccepted,
    frequency: row.frequency,
    weekday: row.weekday == null ? null : Number(row.weekday),
    reminderTime: timeValue(row.reminder_time, '20:00'),
    timeZone: validReminderTimeZone(row.time_zone)
      ? row.time_zone
      : emptyPatientReminderSchedule(timeZone).timeZone,
    quiet: {
      enabled: row.quiet_hours_enabled,
      start: timeValue(row.quiet_start, '22:00'),
      end: timeValue(row.quiet_end, '07:00'),
    },
    activatedLocalDate: row.activated_local_date ?? null,
    consentAccepted,
  }
}

export async function loadPatientReminderSchedule(user, timeZone, isDemo = false) {
  requirePatient(user, isDemo)
  const { data, error } = await supabase
    .from('patient_reminder_schedules')
    .select(
      'enabled, frequency, weekday, reminder_time, time_zone, quiet_hours_enabled, quiet_start, quiet_end, consented_at, consent_revoked_at, activated_local_date',
    )
    .maybeSingle()
  if (error) throw new Error('Não foi possível carregar seus lembretes.')
  return mapSchedule(data, timeZone)
}

export async function savePatientReminderSchedule(user, schedule, isDemo = false) {
  requirePatient(user, isDemo)
  const value = validateReminderSchedule(schedule)
  const { error } = await supabase.rpc(
    'endo_save_patient_reminder_schedule_v2',
    {
      p_schedule: {
        frequency: value.frequency,
        weekday: value.weekday,
        reminderTime: value.reminderTime,
        timeZone: value.timeZone,
        quiet: value.quiet,
      },
      p_consent_accepted: schedule.consentAccepted === true,
      ...(remindersProductionEnabled
        ? { p_consent_version: reminderScheduleConsentVersion }
        : {}),
    },
  )
  if (error) throw new Error('Não foi possível salvar a autorização e o horário.')
  return loadPatientReminderSchedule(user, schedule.timeZone, isDemo)
}

export async function revokePatientReminderSchedule(user, isDemo = false) {
  requirePatient(user, isDemo)
  const { error } = await supabase.rpc(
    'endo_revoke_patient_reminder_schedule_v2',
  )
  if (error) throw new Error('Não foi possível desligar todos os lembretes.')
}

export async function savePatientReminderDeviceConsent(user, subscription, isDemo = false) {
  requirePatient(user, isDemo)
  const { error } = await supabase.rpc(
    'endo_upsert_patient_reminder_push_subscription_v2',
    {
      p_subscription: subscription.toJSON(),
      p_consent_accepted: true,
      ...(remindersProductionEnabled
        ? { p_consent_version: reminderPushConsentVersion }
        : {}),
    },
  )
  if (error) {
    if (error.code === '42501' && /belongs to another account/i.test(error.message ?? ''))
      throw new Error(
        remindersHomologationEnabled
          ? 'Este aparelho está vinculado a outra conta de teste. Desative-o na conta anterior antes de continuar.'
          : 'Este aparelho está vinculado a outra conta. Desative-o na conta anterior antes de continuar.',
      )
    throw new Error('Não foi possível vincular as notificações a esta conta.')
  }
}

export async function removePatientReminderDeviceConsent(user, endpoint, isDemo = false) {
  requirePatient(user, isDemo)
  const { error } = await supabase.rpc(
    'endo_remove_patient_reminder_push_subscription_v2',
    { p_endpoint: endpoint },
  )
  if (error) throw new Error('Não foi possível desligar as notificações deste aparelho.')
}

export function decodeVapidPublicKey(value) {
  if (
    typeof value !== 'string' ||
    value.length > 120 ||
    !/^[A-Za-z0-9_-]+$/.test(value)
  )
    throw new Error(
      remindersHomologationEnabled
        ? 'A chave pública de notificações ainda não está configurada na prévia.'
        : 'As notificações ainda não estão disponíveis.',
    )
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  let bytes
  try {
    const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='))
    bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0))
  } catch {
    throw new Error('A chave pública de notificações está inválida.')
  }
  if (bytes.length !== 65 || bytes[0] !== 4)
    throw new Error('A chave pública de notificações está inválida.')
  return bytes
}

export function matchesReminderVapidKey(subscription, expectedKey) {
  const configuredKey = subscription?.options?.applicationServerKey
  if (configuredKey == null || expectedKey == null) return false

  try {
    const currentKey =
      configuredKey instanceof ArrayBuffer
        ? new Uint8Array(configuredKey)
        : ArrayBuffer.isView(configuredKey)
          ? new Uint8Array(
              configuredKey.buffer,
              configuredKey.byteOffset,
              configuredKey.byteLength,
            )
          : null
    const expected =
      expectedKey instanceof Uint8Array
        ? expectedKey
        : new Uint8Array(expectedKey)
    return Boolean(
      currentKey &&
        currentKey.length === expected.length &&
        currentKey.every((byte, index) => byte === expected[index]),
    )
  } catch {
    return false
  }
}

export function currentReminderLocalDate(timeZone, now = new Date()) {
  return localDateTime(now, timeZone).date
}
