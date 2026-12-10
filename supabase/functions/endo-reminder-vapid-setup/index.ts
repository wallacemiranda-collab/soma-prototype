import { createClient } from '@supabase/supabase-js'
import { createVapidSetupHandler } from './setup.mjs'

const supabaseUrl = Deno.env.get('SUPABASE_URL')
const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')

if (!supabaseUrl || !serviceRoleKey)
  throw new Error('VAPID setup server configuration is missing.')

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
})

Deno.serve(createVapidSetupHandler({ supabase, cryptoProvider: crypto }))
