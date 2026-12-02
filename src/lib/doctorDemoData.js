import { dateBefore } from './patientData.js'

const patients = [
  {
    patient_id: '1a000001-0000-4000-8000-000000000001',
    profile: {
      id: '1a000001-0000-4000-8000-000000000001',
      full_name: 'Ana Exemplo',
      birth_date: '1985-04-11',
      sex: 'female',
      goal_weight: 72,
      weekly_exercise_goal: 150,
      sleep_goal_hours: 8,
      height_cm: 165,
    },
    entries: [
      [30, 78.4, 91, 390, 15],
      [20, 78.1, 90.5, 410, 20],
      [10, 77.8, 90, 420, 25],
      [0, 77.6, 89.5, 430, 30],
    ],
  },
  {
    patient_id: '1a000002-0000-4000-8000-000000000002',
    profile: {
      id: '1a000002-0000-4000-8000-000000000002',
      full_name: 'Bruno Exemplo',
      birth_date: '1974-09-21',
      sex: 'male',
      goal_weight: 84,
      weekly_exercise_goal: 120,
      sleep_goal_hours: 7.5,
      height_cm: 178,
    },
    entries: [
      [30, 94.2, 104, 365, 20],
      [20, 93.8, 103.5, 380, 25],
      [10, 93.5, 103, 400, 30],
      [0, 93.1, 102.5, 405, 35],
    ],
  },
  {
    patient_id: '1a000003-0000-4000-8000-000000000003',
    profile: {
      id: '1a000003-0000-4000-8000-000000000003',
      full_name: 'Carla Exemplo',
      birth_date: '1990-02-03',
      sex: 'female',
      goal_weight: 68,
      weekly_exercise_goal: 150,
      sleep_goal_hours: 8,
      height_cm: 162,
    },
    entries: [
      [30, 74.6, 88, 405, 10],
      [20, 74.3, 87.5, 415, 15],
      [10, 73.9, 87, 425, 20],
      [0, 73.7, 86.5, 435, 25],
    ],
  },
]

function createEntries(patient) {
  return patient.entries
    .map(([days, weight, waist, sleep, activity]) => ({
      id: `${patient.patient_id}-${dateBefore(days)}`,
      entry_date: dateBefore(days),
      weight_kg: weight,
      waist_cm: waist,
      height_cm: patient.profile.height_cm,
      sleep_minutes: sleep,
      activity_minutes: activity,
      water_liters: 1.8,
      mood_score: 7,
    }))
    .sort((a, b) => b.entry_date.localeCompare(a.entry_date))
}

export function getDoctorDemoPatients() {
  return patients.map((patient) => ({
    patient_id: patient.patient_id,
    full_name: patient.profile.full_name,
    granted_at: dateBefore(30),
    expires_at: null,
  }))
}

export function getDoctorDemoPatient(patientId) {
  const patient = patients.find((item) => item.patient_id === patientId)
  if (!patient) return null
  return {
    profile: { ...patient.profile },
    entries: createEntries(patient),
    habitLogs: [],
  }
}

export const doctorDemoProfessional = Object.freeze({
  user_id: 'doctor-demo-professional',
  professional_name: 'Profissional de demonstração',
  profession: 'Medicina',
  council: 'CRM',
  crm: '000000-D',
  crm_state: 'SP',
  share_code: 'DEMO-SOMENTE',
})
