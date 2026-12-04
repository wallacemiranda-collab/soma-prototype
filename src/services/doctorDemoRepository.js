import {
  doctorDemoProfessional,
  getDoctorDemoPatient,
  getDoctorDemoPatients,
} from '../lib/doctorDemoData.js'
import { localDate } from '../lib/patientData.js'
import { summarizeDoctorPatient } from '../lib/doctorPatientSummary.js'

function unavailableWrite() {
  throw new Error('Indisponível na demonstração profissional.')
}

export const doctorDemoRepository = {
  async loadDoctor() {
    return { ...doctorDemoProfessional }
  },
  async listPatients() {
    const today = localDate()
    return getDoctorDemoPatients().map((patient) => {
      const data = getDoctorDemoPatient(patient.patient_id)
      return {
        ...patient,
        summary: summarizeDoctorPatient(data?.entries, today),
      }
    })
  },
  async canRead(patientId) {
    return Boolean(getDoctorDemoPatient(patientId))
  },
  async loadPatient(patientId) {
    const data = getDoctorDemoPatient(patientId)
    if (!data) throw new Error('Paciente fictício não encontrado.')
    return data
  },
  async loadPatientProfile(patientId) {
    const data = getDoctorDemoPatient(patientId)
    if (!data) throw new Error('Paciente fictício não encontrado.')
    return data.profile
  },
  async listForDoctor(patientId) {
    if (!getDoctorDemoPatient(patientId))
      throw new Error('Paciente fictício não encontrado.')
    return []
  },
  async registerDoctor() {
    return unavailableWrite()
  },
  async updateDoctorCode() {
    return unavailableWrite()
  },
  async grant() {
    return unavailableWrite()
  },
  async revoke() {
    return unavailableWrite()
  },
  async saveDoctorFib4() {
    return unavailableWrite()
  },
  async setPatientVisibility() {
    return unavailableWrite()
  },
}
