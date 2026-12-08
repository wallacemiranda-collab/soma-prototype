import { homologationEnabled } from './homologation.js'

const env = import.meta.env ?? {}

export const remindersHomologationEnabled =
  homologationEnabled && env.VITE_REMINDERS_HOMOLOGATION_ENABLED === 'true'

export const reminderVapidPublicKey = String(
  env.VITE_REMINDER_VAPID_PUBLIC_KEY ?? '',
).trim()
