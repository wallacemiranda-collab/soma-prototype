import { useState } from 'react'
import { Link } from 'react-router-dom'
import AppHeader from '../components/AppHeader'
import EvolutionGraph from '../components/EvolutionGraph'
import MetabolicCard from '../components/MetabolicCard'
import { usePatient } from '../contexts/PatientContext'
import { ClinicalEvolution } from './ClinicalPreview'
import { ClinicalAccountEvolution } from './ClinicalWorkspace'
import {
  anthropometryReferences,
  entryAnthropometry,
} from '../lib/anthropometry'
import {
  dateBefore,
  formatDayCount,
  formatDate,
  formatNumber,
  formatSleepDuration,
  weeklyHabitProgress,
} from '../lib/patientData'

export default function Evolution() {
  const { entries, habitLogs } = usePatient()
  return (
    <>
      <EvolutionContent entries={entries} habitLogs={habitLogs} />
      <ClinicalEvolution />
      <ClinicalAccountEvolution />
    </>
  )
}

export function EvolutionContent({ entries, habitLogs, readOnly = false }) {
  const [days, setDays] = useState(30)
  const [count, setCount] = useState(20)
  const visible = entries.filter(
    (entry) => !days || entry.entry_date >= dateBefore(days - 1),
  )
  const weights = visible
    .filter((entry) => entry.weight_kg != null)
    .slice()
    .reverse()
  const current = weights.at(-1)?.weight_kg
  const difference =
    weights.length > 1 ? Number(current) - Number(weights[0].weight_kg) : null
  const waists = visible
    .filter((entry) => entry.waist_cm != null)
    .slice()
    .reverse()
  const sleep = visible
    .filter((entry) => Number(entry.sleep_minutes) > 0)
    .slice()
    .reverse()
  const movement = visible
    .filter((entry) => entry.activity_minutes != null)
    .slice()
    .reverse()
  const latestWeight = weights.at(-1)
  const latestWaist = waists.at(-1)
  const daysWithEntries = new Set(visible.map((entry) => entry.entry_date)).size
  const { bmi, waistHeight: ratio } = readOnly
    ? entryAnthropometry(latestWeight)
    : { bmi: null, waistHeight: null }
  return (
    <>
      {readOnly ? (
        <header className="mb-6">
          <h2 className="text-2xl font-semibold text-soma-900">
            Evolução do paciente
          </h2>
          <p className="mt-2 text-sm text-soma-600">
            Registros informados pelo paciente · somente leitura
          </p>
        </header>
      ) : (
        <AppHeader
          title="Sua evolução"
          subtitle="Histórico das suas próprias anotações"
          simple
        />
      )}
      {!readOnly && (
        <Link
          to="/compartilhar"
          className="mb-5 inline-block rounded-xl bg-soma-100 px-4 py-3 text-sm font-semibold text-soma-800"
        >
          Compartilhar evolução
        </Link>
      )}
      <div className="mb-5 flex flex-wrap gap-2">
        {[7, 30, 90, 0].map((period) => (
          <button
            key={period}
            type="button"
            aria-pressed={days === period}
            onClick={() => {
              setDays(period)
              setCount(20)
            }}
            className={`rounded-full px-4 py-2 text-sm font-semibold ${days === period ? 'bg-soma-800 text-white' : 'bg-white text-soma-600'}`}
          >
            {period ? `${period} dias` : 'Todo o histórico'}
          </button>
        ))}
      </div>
      <section aria-label="Resumo da evolução" className="grid grid-cols-2 gap-3">
        {readOnly ? (
          <>
            <MetabolicCard>
              <p className="text-sm text-soma-600">Último peso no período</p>
              <p className="mt-2 text-xl font-semibold">
                {current == null ? 'Não informado' : formatNumber(current, ' kg')}
              </p>
            </MetabolicCard>
            <MetabolicCard>
              <p className="text-sm text-soma-600">Variação no período</p>
              <p
                className={`mt-2 font-semibold ${difference === null ? 'text-sm' : 'text-xl'}`}
              >
                {difference === null
                  ? 'Sem comparação'
                  : `${difference > 0 ? '+' : ''}${formatNumber(difference, ' kg')}`}
              </p>
            </MetabolicCard>
          </>
        ) : (
          <>
            <MetabolicCard>
              <p className="text-sm text-soma-600">Dias com registro no período</p>
              <p className="mt-2 text-xl font-semibold">
                {formatDayCount(daysWithEntries)}
              </p>
            </MetabolicCard>
            <MetabolicCard>
              <p className="text-sm text-soma-600">Última cintura</p>
              <p className="mt-2 text-xl font-semibold">
                {formatNumber(latestWaist?.waist_cm, ' cm')}
              </p>
              {latestWaist && (
                <p className="mt-2 text-xs text-soma-600">
                  {formatDate(latestWaist.entry_date)}
                </p>
              )}
            </MetabolicCard>
          </>
        )}
      </section>
      {readOnly && (
        <>
          <section
            aria-label="Medidas derivadas"
            className="mt-3 grid grid-cols-2 gap-3"
          >
            <MetabolicCard>
              <h2 className="text-sm text-soma-600">IMC do último peso</h2>
              <p className="mt-2 text-xl font-semibold">
                {bmi === null ? 'Sem cálculo' : `${formatNumber(bmi)} kg/m²`}
              </p>
              <p className="mt-2 text-xs leading-5 text-soma-600">
                {bmi === null
                  ? 'Precisa de peso e altura na mesma anotação.'
                  : `${formatDate(latestWeight.entry_date)} · altura ${formatNumber(latestWeight.height_cm, ' cm')}`}
              </p>
            </MetabolicCard>
            <MetabolicCard>
              <h2 className="text-sm text-soma-600">
                Cintura/altura da última medida
              </h2>
              <p className="mt-2 text-xl font-semibold">
                {ratio === null
                  ? 'Sem cálculo'
                  : new Intl.NumberFormat('pt-BR', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    }).format(ratio)}
              </p>
              <p className="mt-2 text-xs leading-5 text-soma-600">
                {ratio === null
                  ? 'Precisa de cintura e altura na mesma anotação.'
                  : `${formatDate(latestWaist.entry_date)} · altura ${formatNumber(latestWaist.height_cm, ' cm')}`}
              </p>
            </MetabolicCard>
          </section>
          <div className="mt-3 text-xs leading-5 text-soma-600">
            <p>
              São medidas de acompanhamento, não um diagnóstico. A altura é a
              registrada em cada anotação; não estimamos alturas ausentes. Este
              resultado é uma triagem e não substitui avaliação médica. Converse com
              seu médico.
            </p>
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
              {anthropometryReferences.map((reference) => (
                <a
                  key={reference.url}
                  href={reference.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline"
                >
                  {reference.title}
                </a>
              ))}
            </div>
          </div>
        </>
      )}
      <MetricEvolutionCard
        title="Peso registrado"
        label="Peso registrado, em quilogramas"
        unit="kg"
        entries={weights}
        getValue={(entry) => entry.weight_kg}
        emptyMessage="Ainda não há medidas de peso neste período."
        readOnly={readOnly}
      />
      <MetricEvolutionCard
        title="Cintura registrada"
        label="Cintura registrada, em centímetros"
        unit="cm"
        entries={waists}
        getValue={(entry) => entry.waist_cm}
        emptyMessage="Ainda não há medidas de cintura neste período."
        readOnly={readOnly}
      />
      <MetricEvolutionCard
        title="Sono registrado"
        label="Sono registrado, em minutos por noite"
        unit="sleep"
        entries={sleep}
        getValue={(entry) => entry.sleep_minutes}
        emptyMessage="Ainda não há registros de sono neste período."
        readOnly={readOnly}
      />
      <MetricEvolutionCard
        title="Movimento registrado"
        label="Movimento registrado, em minutos por anotação"
        unit="min"
        entries={movement}
        getValue={(entry) => entry.activity_minutes}
        emptyMessage="Ainda não há registros de movimento neste período."
        readOnly={readOnly}
      />
      <MetabolicCard className="mt-5">
        <h2 className="mb-4 font-semibold">
          Hábitos marcados · últimos 7 dias
        </h2>
        <EvolutionGraph
          points={weeklyHabitProgress(habitLogs, new Date(), entries)}
          label="Percentual de hábitos marcados por dia"
        />
      </MetabolicCard>
      <section
        aria-labelledby="period-records-title"
        className="mt-7"
      >
        <h2 id="period-records-title" className="mb-4 text-lg font-semibold">
          Registros no período
        </h2>
        {!visible.length ? (
          <MetabolicCard>
            <p className="text-sm text-soma-600">
              Seu histórico aparecerá aqui depois do primeiro registro.
            </p>
            {!readOnly && (
              <Link
                to="/registro"
                className="mt-4 inline-block font-semibold text-soma-600"
              >
                Fazer meu primeiro registro
              </Link>
            )}
          </MetabolicCard>
        ) : (
          <div className="space-y-3">
            {visible.slice(0, count).map((entry) => {
              const fields = [
                ['Peso', entry.weight_kg, ' kg'],
                ['Cintura', entry.waist_cm, ' cm'],
                ['Altura de referência', entry.height_cm, ' cm'],
                ['Sono', entry.sleep_minutes, 'sleep'],
                ['Movimento', entry.activity_minutes, ' min'],
                ['Água', entry.water_liters, ' L'],
                ['Bem-estar', entry.mood_score, '/10'],
              ]
              const availableFields = fields.filter(
                ([, value, unit]) =>
                  value != null &&
                  (unit !== 'sleep' || Number(value) > 0),
              )

              return (
                <MetabolicCard key={entry.id}>
                  <h3 className="font-semibold">
                    {new Intl.DateTimeFormat('pt-BR', {
                      dateStyle: 'medium',
                    }).format(new Date(`${entry.entry_date}T12:00:00`))}
                  </h3>
                  {availableFields.length ? (
                    <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                      {availableFields.map(([label, value, unit]) => (
                        <div key={label}>
                          <dt className="text-xs text-soma-600">{label}</dt>
                          <dd className="mt-1">
                            {unit === 'sleep'
                              ? formatSleepDuration(value)
                              : formatNumber(value, unit)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  ) : (
                    <p className="mt-3 text-sm text-soma-600">
                      Registro sem medidas
                    </p>
                  )}
                  {!readOnly && (
                    <Link
                      to={`/registro?data=${entry.entry_date}`}
                      className="mt-4 inline-block text-sm font-semibold text-soma-600"
                    >
                      Editar registro
                    </Link>
                  )}
                </MetabolicCard>
              )
            })}
            {visible.length > count && (
              <button
                type="button"
                onClick={() => setCount((currentCount) => currentCount + 20)}
                className="w-full rounded-xl bg-white p-4 font-semibold text-soma-800"
              >
                Mostrar mais registros
              </button>
            )}
          </div>
        )}
      </section>
    </>
  )
}

function MetricEvolutionCard({
  title,
  label,
  unit,
  entries,
  getValue,
  emptyMessage,
  readOnly,
}) {
  if (readOnly && !entries.length) return null

  const points = entries.map((entry) => ({
    day: formatDate(entry.entry_date),
    value: Number(getValue(entry)),
  }))
  const latestValue = points.at(-1)?.value
  const latestLabel =
    unit === 'sleep'
      ? formatSleepDuration(latestValue)
      : formatNumber(latestValue, unit === 'kg' ? ' kg' : ` ${unit}`)

  return (
    <MetabolicCard className="mt-5">
      <h2 className="mb-2 font-semibold">{title}</h2>
      {points.length ? (
        <>
          <p className="mb-3 text-sm text-soma-600">
            Registro mais recente: <strong>{latestLabel}</strong>
          </p>
          <EvolutionGraph points={points} label={label} />
        </>
      ) : (
        <p className="text-sm text-soma-600">{emptyMessage}</p>
      )}
    </MetabolicCard>
  )
}
