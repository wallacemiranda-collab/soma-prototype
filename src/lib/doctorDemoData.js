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
      [84, 84.6, 98, 360, 15],
      [77, 84.2, 97.4, 365, 20],
      [70, 83.9, 96.9, 375, 20],
      [63, 83.5, 96.1, 380, 25],
      [56, 83.1, 95.6, 390, 25],
      [49, 82.8, 95, 395, 30],
      [42, 82.4, 94.7, 400, 30],
      [35, 82.1, 94.2, 405, 30],
      [28, 81.8, 93.8, 410, 35],
      [21, 81.5, 93.5, 415, 35],
      [14, 81.3, 93, 420, 35],
      [7, 81, 92.6, 430, 40],
      [0, 80.8, 92.2, 435, 40],
    ],
    habitLogs: [
      [0, 'nutrition'],
      [0, 'wellbeing'],
      [1, 'sleep'],
      [1, 'movement'],
      [2, 'nutrition'],
      [2, 'wellbeing'],
      [3, 'sleep'],
      [3, 'movement'],
      [4, 'nutrition'],
      [5, 'wellbeing'],
      [6, 'sleep'],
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
      [84, 94.2, 104, 350, 10],
      [63, 94.1, 104, 360, 15],
      [42, 94.2, 103.8, 380, 20],
      [14, 94.3, 103.8, 405, 25],
      [0, 94.2, 103.5, 420, 30],
    ],
    habitLogs: [
      [0, 'sleep'],
      [0, 'movement'],
      [15, 'nutrition'],
      [42, 'wellbeing'],
    ],
  },
  {
    patient_id: '1a000003-0000-4000-8000-000000000003',
    profile: {
      id: '1a000003-0000-4000-8000-000000000003',
      full_name: 'Carla Exemplo',
      birth_date: '1990-02-03',
      sex: 'female',
      goal_weight: null,
      weekly_exercise_goal: 150,
      sleep_goal_hours: 8,
      height_cm: 162,
    },
    entries: [
      [56, null, null, 365, 15],
      [42, null, null, 380, 20],
      [28, null, null, 395, 25],
      [21, null, null, 405, 25],
      [14, null, null, 420, 30],
      [7, null, null, 430, 35],
      [0, null, null, 440, 40],
    ],
    habitLogs: [
      [0, 'sleep'],
      [0, 'movement'],
      [1, 'sleep'],
      [2, 'movement'],
      [3, 'sleep'],
      [4, 'movement'],
      [5, 'sleep'],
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
      water_liters: weight === null ? null : 1.8,
      mood_score: weight === null ? null : 7,
    }))
    .sort((a, b) => b.entry_date.localeCompare(a.entry_date))
}

function createHabitLogs(patient) {
  return patient.habitLogs.map(([days, habit_key]) => {
    const logged_at = dateBefore(days)
    return {
      id: `${patient.patient_id}-${logged_at}-${habit_key}`,
      logged_at,
      habit_key,
      value: 1,
    }
  })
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
    habitLogs: createHabitLogs(patient),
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
