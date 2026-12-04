import {
  formatSummaryDate,
  formatSummaryDelta,
} from '../lib/doctorPatientSummary.js'

function daysAgoLabel(value) {
  if (value === null) return 'Sem registros'
  if (value === 0) return 'hoje'
  return `há ${value} ${value === 1 ? 'dia' : 'dias'}`
}

function MeasureSummary({ label, unit, measure }) {
  if (!measure?.hasMeasurement) return null

  return (
    <p>
      <span className="font-medium">{label}:</span>{' '}
      {measure.delta === null
        ? 'Sem dados suficientes'
        : `${formatSummaryDelta(measure.delta)} ${unit} desde ${formatSummaryDate(measure.baselineDate)}`}
    </p>
  )
}

export default function DoctorPatientSummary({ fullName, summary }) {
  if (!summary) return null

  const countLabel = summary.recordsLast30Days === 1 ? 'registro' : 'registros'

  return (
    <div
      role="group"
      aria-label={`Resumo dos registros de ${fullName}`}
      className="mt-4 space-y-1 border-t border-soma-100 pt-4 text-sm leading-6 text-soma-700"
    >
      <p>Último registro: {daysAgoLabel(summary.lastRecordDaysAgo)}</p>
      <p>
        {summary.recordsLast30Days} {countLabel} nos últimos 30 dias
      </p>
      <MeasureSummary label="Peso" unit="kg" measure={summary.weight} />
      <MeasureSummary label="Cintura" unit="cm" measure={summary.waist} />
    </div>
  )
}
