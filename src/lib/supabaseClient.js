import { createClient } from '@supabase/supabase-js'
import { readBackendConfig } from './backendConfig.js'
import { homologationEnabled } from '../config/homologation.js'
import { phase3Preview } from '../config/phase3Preview.js'
import { doctorDemoEnabled } from '../config/doctorDemo.js'

const env = import.meta.env ?? {}
const { url, key, configured } = readBackendConfig(env)

export const isSupabaseConfigured =
  configured && !phase3Preview.requested && !doctorDemoEnabled
export const isGoogleAuthEnabled =
  isSupabaseConfigured &&
  !homologationEnabled &&
  env.VITE_GOOGLE_AUTH_ENABLED === 'true'

export const supabase = isSupabaseConfigured ? createClient(url, key) : null
