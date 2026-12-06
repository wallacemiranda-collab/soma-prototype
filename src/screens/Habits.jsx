import { useState } from 'react'
import AppHeader from '../components/AppHeader'
import HabitItem from '../components/HabitItem'
import HabitRing from '../components/HabitRing'
import MetabolicCard from '../components/MetabolicCard'
import { Feedback, FormField } from '../components/ui'
import { usePatient } from '../contexts/PatientContext'
import {
  dateBefore,
  formatNumber,
  habitGoalAssessment,
  habitsForDate,
  localDate,
} from '../lib/patientData'

export default function Habits() {
  const { habitLogs, entries, profile, saveHabit } = usePatient()
  const [date, setDate] = useState(localDate())
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const selectedEntry = entries.find((entry) => entry.entry_date === date)
  const habits = habitsForDate(habitLogs, date, entries)
  const completed = habits.filter((habit) => habit.done).length
  async function toggle(id) {
    if (pending) return
    setPending(true)
    setError('')
    try {
      await saveHabit(date, id, !habits.find((habit) => habit.id === id).done)
    } catch {
      setError(
        'Não foi possível salvar. Confira sua conexão e tente novamente.',
      )
    } finally {
      setPending(false)
    }
  }
  return (
    <>
      <AppHeader
        title="Hábitos"
        subtitle="Seu ritmo, suas pequenas escolhas"
        simple
      />
      <FormField
        label="Dia do registro"
        type="date"
        value={date}
        max={localDate()}
        min={dateBefore(365)}
        required
        disabled={pending}
        onChange={(event) => {
          if (event.target.value) {
            setDate(event.target.value)
            setError('')
          }
        }}
      />
      <MetabolicCard emphasis className="mt-5">
        <div className="flex justify-between">
          <div>
            <p className="text-sm text-soma-100">Hábitos registrados neste dia</p>
            <p className="mt-2 text-3xl font-semibold">
              {completed}/{habits.length}
            </p>
          </div>
          <HabitRing value={Math.round((completed / habits.length) * 100)} />
        </div>
        <p className="mt-4 text-sm text-soma-100">
          O check indica que algo foi registrado, não que uma meta foi
          alcançada. O objetivo pessoal de sono aparece separadamente quando
          está cadastrado no perfil.
        </p>
      </MetabolicCard>
      <div className="mt-5">
        <Feedback error={error} />
      </div>
      <div className="mt-4 space-y-3">
        {habits.map((habit) => (
          <HabitItem
            key={habit.id}
            habit={habit}
            description={
              habit.id === 'movement' &&
              selectedEntry?.activity_minutes != null
                ? `Registrado: ${formatNumber(selectedEntry.activity_minutes, ' min')}.`
                : null
            }
            assessment={habitGoalAssessment(habit.id, date, entries, profile)}
            onToggle={toggle}
            disabled={pending}
          />
        ))}
      </div>
    </>
  )
}
