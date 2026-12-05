import { Activity, CalendarDays, MoonStar } from 'lucide-react'
import MetabolicCard from './MetabolicCard'
import {
  formatDayCount,
  formatNumber,
  weeklyPatientSummary,
} from '../lib/patientData'

export default function WeeklySummaryCard({ entries, habitLogs, profile }) {
  const summary = weeklyPatientSummary(entries, habitLogs, profile)
  const { sleep, movement } = summary

  return (
    <section aria-label="Resumo da semana" className="mt-5">
      <MetabolicCard>
        <div className="flex items-center gap-2 text-soma-800">
          <CalendarDays className="h-5 w-5" aria-hidden="true" />
          <h2 className="text-lg font-semibold">Resumo da semana</h2>
        </div>
        <p className="mt-1 text-xs text-soma-600">
          Últimos 7 dias, incluindo hoje. São descrições dos seus registros, não
          uma avaliação clínica.
        </p>

        <div className="mt-4 rounded-2xl bg-soma-50 p-4">
          <p className="text-sm font-medium text-soma-900">
            Anotações em {summary.daysWithEntries} de 7 dias.
          </p>
          <p className="mt-1 text-sm text-soma-700">
            Hábitos marcados em {summary.habitMarkedDays} de 7 dias.
          </p>
        </div>

        <dl className="mt-3 divide-y divide-soma-100">
          <div className="py-3">
            <dt className="flex items-center gap-2 text-sm font-semibold text-soma-800">
              <MoonStar className="h-4 w-4" aria-hidden="true" />
              Sono
            </dt>
            <dd className="mt-1 pl-6 text-sm leading-5 text-soma-700">
              Registrado em {sleep.daysRecorded} de 7 dias.
            </dd>
            <dd className="pl-6 text-sm leading-5 text-soma-700">
              {sleep.goalHours === null ? (
                'Objetivo pessoal de sono não definido no perfil.'
              ) : sleep.daysRecorded === 0 ? (
                `Sem dados para comparar com seu objetivo de ${formatNumber(sleep.goalHours, ' h')}.`
              ) : (
                <>
                  Alcançou seu objetivo de {formatNumber(sleep.goalHours, ' h')}
                  {' em '}
                  {sleep.daysWithinGoal} de {formatDayCount(sleep.daysRecorded)}
                  {' com sono registrado.'}
                </>
              )}
            </dd>
          </div>

          <div className="py-3">
            <dt className="flex items-center gap-2 text-sm font-semibold text-soma-800">
              <Activity className="h-4 w-4" aria-hidden="true" />
              Movimento
            </dt>
            <dd className="mt-1 pl-6 text-sm leading-5 text-soma-700">
              {formatNumber(movement.minutesRecorded, ' min')} registrados em{' '}
              {movement.daysRecorded} de 7 dias.
            </dd>
            <dd className="pl-6 text-sm leading-5 text-soma-700">
              {movement.status === 'no-goal' ? (
                'Objetivo pessoal semanal não definido no perfil.'
              ) : movement.status === 'no-data' ? (
                `Sem dados para comparar com seu objetivo de ${formatNumber(movement.goalMinutes, ' min/semana')}.`
              ) : movement.status === 'met' ? (
                `O total registrado alcançou seu objetivo de ${formatNumber(movement.goalMinutes, ' min/semana')}.`
              ) : movement.status === 'not-met' ? (
                `Os registros ficaram abaixo do seu objetivo de ${formatNumber(movement.goalMinutes, ' min/semana')}.`
              ) : (
                `Objetivo pessoal: ${formatNumber(movement.goalMinutes, ' min/semana')}. Dados parciais; dias sem anotação não são considerados zero.`
              )}
            </dd>
          </div>
        </dl>
      </MetabolicCard>
    </section>
  )
}
