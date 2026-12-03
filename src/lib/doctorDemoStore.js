import { doctorDemoEnabled } from '../config/doctorDemo.js'

export const doctorDemoStorageKey = 'endo-doctor-demo-v1'

function browserStorage() {
  try {
    return globalThis.sessionStorage
  } catch {
    return undefined
  }
}

export function createDoctorDemoStore(storage = browserStorage(), enabled = doctorDemoEnabled) {
  return {
    read() {
      if (!enabled) return false
      try {
        return storage?.getItem(doctorDemoStorageKey) === 'active'
      } catch {
        return false
      }
    },
    start() {
      if (!enabled) return false
      try {
        storage?.setItem(doctorDemoStorageKey, 'active')
        return true
      } catch {
        return false
      }
    },
    clear() {
      try {
        storage?.removeItem(doctorDemoStorageKey)
      } catch {
        // A demo marker is only a per-tab convenience, not an authorization.
      }
    },
  }
}

export const doctorDemoStore = createDoctorDemoStore()

export function doctorDemoSession() {
  return {
    user: {
      id: 'doctor-demo-professional',
      email: 'profissional@demonstracao.invalid',
      user_metadata: { full_name: 'Profissional de demonstração' },
    },
  }
}
