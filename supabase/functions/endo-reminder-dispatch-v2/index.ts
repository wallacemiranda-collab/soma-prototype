import { createClient } from '@supabase/supabase-js'
import webPush from 'web-push'
import { createReminderDispatchHandler } from './dispatch.mjs'

const supabaseUrl = Deno.env.get('SUPABASE_URL')
const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')

if (!supabaseUrl || !serviceRoleKey)
  throw new Error('Reminder dispatcher server configuration is missing.')

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
})

Deno.serve(createReminderDispatchHandler({
  supabase,
  webPush,
  env: { VAPID_SUBJECT: Deno.env.get('ENDO_REMINDER_VAPID_SUBJECT') },
}))
