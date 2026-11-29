import { homologationProject } from './homologation.js'
import { phase3Preview } from './phase3Preview.js'

export const productionProject = 'trlwhngxqfgksiponpzk'

export function readCgmPilotConfig(env = {}, phase3Requested = false) {
  const homologationTarget =
    env.VITE_CGM_PILOT_ENV === 'homologation' &&
    env.VITE_DEPLOYMENT_TARGET === 'preview' &&
    env.VITE_HOMOLOGATION_ENABLED === 'true' &&
    env.VITE_SUPABASE_URL === `https://${homologationProject}.supabase.co`
  const productionTarget =
    env.VITE_CGM_PILOT_ENV === 'production' &&
    env.VITE_DEPLOYMENT_TARGET === 'production' &&
    env.VITE_HOMOLOGATION_ENABLED === 'false' &&
    env.VITE_SUPABASE_URL === `https://${productionProject}.supabase.co`
  const environment = homologationTarget
    ? 'homologation'
    : productionTarget
      ? 'production'
      : 'disabled'

  return {
    environment: phase3Requested ? 'disabled' : environment,
    enabled:
      !phase3Requested &&
      env.VITE_CGM_PILOT_ENABLED === 'true' &&
      environment !== 'disabled',
  }
}

const config = readCgmPilotConfig(import.meta.env ?? {}, phase3Preview.requested)

export const cgmPilotEnabled = config.enabled
export const cgmPilotEnvironment = config.environment
