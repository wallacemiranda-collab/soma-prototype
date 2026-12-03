export function readDoctorDemoEnabled(environment = {}) {
  return (
    environment.VITE_DOCTOR_DEMO_ENABLED === 'true' &&
    environment.VITE_DOCTOR_DEMO_PREVIEW === 'true'
  )
}

export const doctorDemoEnabled = readDoctorDemoEnabled(import.meta.env ?? {})
