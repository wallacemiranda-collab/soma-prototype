import { homologationEnabled } from './homologation.js'

const env = import.meta.env ?? {}

export const remindersHomologationEnabled =
  homologationEnabled && env.VITE_REMINDERS_HOMOLOGATION_ENABLED === 'true'

export const remindersProductionEnabled =
  env.PROD === true &&
  !homologationEnabled &&
  env.VITE_REMINDERS_PRODUCTION_ENABLED === 'true'

export const reminderScheduleConsentVersion = remindersProductionEnabled
  ? 'endo-reminders-v1'
  : 'endo-reminders-v2'

export const reminderPushConsentVersion = remindersProductionEnabled
  ? 'endo-reminder-push-v1'
  : 'endo-reminder-push-homologation-v2'

export const reminderVapidPublicKey = String(
  env.VITE_REMINDER_VAPID_PUBLIC_KEY ?? '',
).trim()
