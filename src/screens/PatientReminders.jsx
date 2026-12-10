import { useEffect, useMemo, useState } from 'react'
import { Bell, BellOff, Clock, Smartphone } from 'lucide-react'
import { Navigate } from 'react-router-dom'
import AppHeader from '../components/AppHeader'
import {
  Card,
  Feedback,
  FormField,
  PrimaryButton,
  SelectField,
} from '../components/ui'
import { useAuth } from '../contexts/AuthContext'
import {
  reminderVapidPublicKey,
  remindersHomologationEnabled,
  remindersProductionEnabled,
} from '../config/reminderPush'
import { canManagePatientReminders } from '../lib/patientReminderAccess'
import { nextReminder } from '../lib/reminderSchedule'
import {
  currentReminderLocalDate,
  decodeVapidPublicKey,
  emptyPatientReminderSchedule,
  loadPatientReminderSchedule,
  matchesReminderVapidKey,
  removePatientReminderDeviceConsent,
  revokePatientReminderSchedule,
  savePatientReminderDeviceConsent,
  savePatientReminderSchedule,
} from '../services/patientReminders'

const weekdays = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
]

const timeZones = [
  'America/Sao_Paulo',
  'America/Manaus',
  'America/Belem',
  'America/Rio_Branco',
  'America/Noronha',
  'UTC',
]

function isStandalone() {
  return Boolean(
    window.matchMedia?.('(display-mode: standalone)').matches ||
      window.navigator.standalone,
  )
}

function isAppleMobile() {
  return (
    /iPhone|iPad|iPod/i.test(window.navigator.userAgent) ||
    (window.navigator.platform === 'MacIntel' &&
      window.navigator.maxTouchPoints > 1)
  )
}

function formatNextReminder(reminder) {
  const date = new Date(`${reminder.localDate}T12:00:00.000Z`)
  const dateLabel = new Intl.DateTimeFormat('pt-BR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(date)
  return `${dateLabel}, às ${reminder.time}`
}

export default function PatientReminders() {
  const { user, isDemo } = useAuth()
  const allowed = canManagePatientReminders({
    homologationEnabled: remindersHomologationEnabled,
    productionEnabled: remindersProductionEnabled,
    isDemo,
    user,
  })
  const [schedule, setSchedule] = useState(() =>
    emptyPatientReminderSchedule(
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    ),
  )
  const [savedSchedule, setSavedSchedule] = useState(null)
  const [deviceConsent, setDeviceConsent] = useState(false)
  const [hasLocalSubscription, setHasLocalSubscription] = useState(false)
  const [workerState, setWorkerState] = useState('preparing')
  const [appleMobile] = useState(isAppleMobile)
  const [standalone, setStandalone] = useState(isStandalone)
  const [loading, setLoading] = useState(true)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  useEffect(() => {
    if (!allowed) return undefined
    const nodes = [
      Object.assign(document.createElement('link'), {
        rel: 'manifest',
        href: '/manifest.webmanifest',
      }),
      Object.assign(document.createElement('link'), {
        rel: 'apple-touch-icon',
        href: remindersProductionEnabled
          ? '/icons/endo-180.png'
          : '/icons/endo-preview-180.png',
      }),
      Object.assign(document.createElement('meta'), {
        name: 'apple-mobile-web-app-capable',
        content: 'yes',
      }),
      Object.assign(document.createElement('meta'), {
        name: 'apple-mobile-web-app-title',
        content: 'Endo +',
      }),
    ]
    document.head.append(...nodes)
    return () => nodes.forEach((node) => node.remove())
  }, [allowed])

  useEffect(() => {
    if (!allowed) return undefined
    let active = true
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
    loadPatientReminderSchedule(user, timeZone, isDemo)
      .then((value) => {
        if (active) {
          setSchedule(value)
          setSavedSchedule(value)
        }
      })
      .catch((failure) => {
        if (active) setError(failure.message)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [allowed, isDemo, user])

  useEffect(() => {
    if (!allowed) return undefined
    if (
      !window.isSecureContext ||
      !('serviceWorker' in navigator) ||
      !('PushManager' in window)
    ) {
      setWorkerState('unavailable')
      return undefined
    }
    let active = true
    navigator.serviceWorker
      .register('/patient-reminders-sw.js', {
        scope: '/',
        updateViaCache: 'none',
      })
      .then(async (registration) => {
        if (!active) return
        setWorkerState('ready')
        const subscription = await registration.pushManager.getSubscription()
        if (active) setHasLocalSubscription(Boolean(subscription))
      })
      .catch(() => {
        if (active) setWorkerState('unavailable')
      })
    const display = window.matchMedia?.('(display-mode: standalone)')
    const updateStandalone = () => setStandalone(isStandalone())
    display?.addEventListener('change', updateStandalone)
    return () => {
      active = false
      display?.removeEventListener('change', updateStandalone)
    }
  }, [allowed])

  const upcoming = useMemo(() => {
    if (!savedSchedule?.enabled) return null
    try {
      return nextReminder(savedSchedule)
    } catch {
      return null
    }
  }, [savedSchedule])

  if (!allowed) return <Navigate to="/home" replace />

  function changeSchedule(patch) {
    setSchedule((current) => ({ ...current, ...patch }))
    setError('')
    setMessage('')
  }

  function changeFrequency(frequency) {
    const timeZone = schedule.timeZone
    changeSchedule({
      frequency,
      weekday:
        frequency === 'daily'
          ? null
          : schedule.weekday == null
            ? 1
            : schedule.weekday,
      activatedLocalDate:
        frequency === 'fortnightly'
          ? schedule.activatedLocalDate ??
            currentReminderLocalDate(timeZone)
          : null,
    })
  }

  async function saveSchedule(event) {
    event.preventDefault()
    if (pending || loading) return
    setPending(true)
    setError('')
    setMessage('')
    try {
      if (!schedule.enabled) {
        if (!savedSchedule?.enabled) {
          setMessage('Nenhum lembrete está ativo. Marque a autorização para ativar a agenda.')
          return
        }
        await revokePatientReminderSchedule(user, isDemo)
        let localRemoved = true
        try {
          const registration = await navigator.serviceWorker.getRegistration('/')
          const subscription = await registration?.pushManager?.getSubscription()
          if (subscription)
            localRemoved = await subscription.unsubscribe()
        } catch {
          localRemoved = false
        }
        const disabled = {
          ...schedule,
          enabled: false,
          consentAccepted: false,
        }
        setSchedule(disabled)
        setSavedSchedule(disabled)
        setHasLocalSubscription(false)
        setDeviceConsent(false)
        setMessage(
          localRemoved
            ? 'A agenda foi desligada e os aparelhos foram removidos do envio.'
            : 'A agenda foi desligada no serviço. Não foi possível limpar a assinatura local deste navegador.',
        )
        return
      }
      if (!schedule.consentAccepted) {
        setError('Para ativar a agenda, marque primeiro a autorização do lembrete.')
        return
      }
      const saved = await savePatientReminderSchedule(user, schedule, isDemo)
      setSchedule(saved)
      setSavedSchedule(saved)
      setMessage('Sua agenda de lembretes foi salva. O serviço tentará enviar no horário escolhido; a entrega não é garantida.')
    } catch (failure) {
      setError(failure.message || 'Não foi possível salvar as preferências.')
    } finally {
      setPending(false)
    }
  }

  async function activateDevice(event) {
    event.preventDefault()
    if (pending) return
    setError('')
    setMessage('')
    if (!savedSchedule?.enabled) {
      setError('Ative e salve primeiro a agenda de lembretes.')
      return
    }
    if (!deviceConsent) {
      setError('Marque a autorização separada para este aparelho.')
      return
    }
    if (appleMobile && !standalone) {
      setMessage('No iPhone, adicione o Endo + à Tela de Início e abra pelo ícone antes de ativar as notificações.')
      return
    }
    if (
      workerState !== 'ready' ||
      !('Notification' in window) ||
      !('PushManager' in window)
    ) {
      setError('Este navegador não oferece notificações compatíveis nesta instalação.')
      return
    }
    let applicationServerKey
    try {
      applicationServerKey = decodeVapidPublicKey(reminderVapidPublicKey)
    } catch (failure) {
      setError(failure.message)
      return
    }
    if (Notification.permission === 'denied') {
      setError('As notificações estão bloqueadas. Reative Endo + nas configurações de notificações do aparelho e tente novamente.')
      return
    }

    setPending(true)
    try {
      const permissionRequest = Notification.requestPermission()
      const permission = await permissionRequest
      if (permission !== 'granted') {
        setMessage('A permissão não foi concedida. Nenhuma notificação será enviada a este aparelho.')
        return
      }
      const registration = await navigator.serviceWorker.ready
      let subscription = await registration.pushManager.getSubscription()
      let createdHere = false
      if (
        subscription &&
        !matchesReminderVapidKey(subscription, applicationServerKey)
      ) {
        const unsubscribed = await subscription.unsubscribe()
        subscription = unsubscribed
          ? null
          : await registration.pushManager.getSubscription()
        if (subscription)
          throw new Error('Não foi possível renovar a inscrição deste aparelho. Tente novamente.')
      }
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey,
        })
        createdHere = true
      }
      try {
        await savePatientReminderDeviceConsent(user, subscription, isDemo)
      } catch (failure) {
        if (createdHere) await subscription.unsubscribe().catch(() => false)
        throw failure
      }
      setHasLocalSubscription(true)
      setDeviceConsent(false)
      setMessage('Este aparelho foi vinculado à sua agenda. A chegada dos avisos depende do navegador, da conexão e das configurações do aparelho.')
    } catch (failure) {
      setError(failure.message || 'Não foi possível ativar as notificações neste aparelho.')
    } finally {
      setPending(false)
    }
  }

  async function disableDevice() {
    if (pending) return
    setPending(true)
    setError('')
    setMessage('')
    try {
      const registration = await navigator.serviceWorker.ready
      const subscription = await registration.pushManager.getSubscription()
      if (!subscription) {
        setHasLocalSubscription(false)
        setMessage('Este navegador não tem uma assinatura local ativa.')
        return
      }
      await removePatientReminderDeviceConsent(user, subscription.endpoint, isDemo)
      const localRemoved = await subscription.unsubscribe().catch(() => false)
      setHasLocalSubscription(false)
      setDeviceConsent(false)
      setMessage(
        localRemoved
          ? 'As notificações deste aparelho foram desligadas. A agenda continua ativa nos outros aparelhos autorizados.'
          : 'O serviço deixou de enviar avisos a este aparelho, mas o navegador não confirmou a remoção local.',
      )
    } catch (failure) {
      setError(failure.message || 'Não foi possível desligar as notificações deste aparelho.')
    } finally {
      setPending(false)
    }
  }

  return (
    <>
      <AppHeader
        title="Meus lembretes"
        subtitle="Você escolhe o horário e pode desligar quando quiser"
        simple
      />

      {loading ? (
        <p role="status" className="rounded-2xl bg-white p-5 text-sm text-soma-600">
          Carregando suas preferências...
        </p>
      ) : (
        <>
          {savedSchedule?.enabled && upcoming && (
            <Card className="mb-4 border border-soma-100">
              <div className="flex items-center gap-3 text-soma-700">
                <Clock size={20} aria-hidden="true" />
                <div>
                  <p className="text-sm">Próximo lembrete previsto</p>
                  <p className="font-semibold capitalize">
                    {formatNextReminder(upcoming)}
                  </p>
                </div>
              </div>
            </Card>
          )}

          <form onSubmit={saveSchedule} className="space-y-4">
            <Card>
              <h2 className="font-semibold">Agenda de lembretes</h2>
              <label className="mt-4 flex items-start gap-3 text-sm font-medium leading-6">
                <input
                  type="checkbox"
                  checked={schedule.enabled}
                  disabled={pending}
                  onChange={(event) =>
                    changeSchedule({ enabled: event.target.checked })
                  }
                  className="mt-1 h-5 w-5 shrink-0 accent-soma-800"
                />
                Ativar minha agenda de lembretes
              </label>
              <SelectField
                label="Frequência"
                value={schedule.frequency}
                disabled={pending}
                onChange={(event) => changeFrequency(event.target.value)}
                className="mt-4"
              >
                <option value="daily">Todos os dias</option>
                <option value="weekly">Uma vez por semana</option>
                <option value="fortnightly">A cada duas semanas</option>
              </SelectField>
              {schedule.frequency !== 'daily' && (
                <SelectField
                  label="Dia da semana"
                  value={schedule.weekday}
                  disabled={pending}
                  onChange={(event) =>
                    changeSchedule({ weekday: Number(event.target.value) })
                  }
                  className="mt-4"
                >
                  {weekdays.map((day, index) => (
                    <option value={index} key={day}>
                      {day}
                    </option>
                  ))}
                </SelectField>
              )}
              <FormField
                label="Horário do lembrete"
                type="time"
                required
                value={schedule.reminderTime}
                disabled={pending}
                onChange={(event) =>
                  changeSchedule({ reminderTime: event.target.value })
                }
                className="mt-4"
              />
              <SelectField
                label="Fuso horário"
                value={schedule.timeZone}
                disabled={pending}
                onChange={(event) =>
                  changeSchedule({ timeZone: event.target.value })
                }
                className="mt-4"
              >
                {[...new Set([schedule.timeZone, ...timeZones])].map((zone) => (
                  <option value={zone} key={zone}>
                    {zone}
                  </option>
                ))}
              </SelectField>
            </Card>

            <Card>
              <h2 className="font-semibold">Horário de silêncio</h2>
              <label className="mt-4 flex items-start gap-3 text-sm font-medium leading-6">
                <input
                  type="checkbox"
                  checked={schedule.quiet.enabled}
                  disabled={pending}
                  onChange={(event) =>
                    changeSchedule({
                      quiet: {
                        ...schedule.quiet,
                        enabled: event.target.checked,
                      },
                    })
                  }
                  className="mt-1 h-5 w-5 shrink-0 accent-soma-800"
                />
                Respeitar meu horário de silêncio
              </label>
              <div className="mt-4 grid grid-cols-2 gap-3">
                <FormField
                  label="Começa"
                  type="time"
                  required
                  value={schedule.quiet.start}
                  disabled={pending}
                  onChange={(event) =>
                    changeSchedule({
                      quiet: { ...schedule.quiet, start: event.target.value },
                    })
                  }
                />
                <FormField
                  label="Termina"
                  type="time"
                  required
                  value={schedule.quiet.end}
                  disabled={pending}
                  onChange={(event) =>
                    changeSchedule({
                      quiet: { ...schedule.quiet, end: event.target.value },
                    })
                  }
                />
              </div>
              <p className="mt-3 text-xs leading-5 text-soma-600">
                Pode atravessar a meia-noite. O horário do lembrete precisa ficar fora deste período.
              </p>
            </Card>

            <Card>
              <h2 className="font-semibold">Autorização da agenda</h2>
              <label className="mt-3 flex items-start gap-3 text-sm leading-6 text-soma-700">
                <input
                  type="checkbox"
                  checked={schedule.consentAccepted}
                  disabled={pending}
                  onChange={(event) =>
                    changeSchedule({ consentAccepted: event.target.checked })
                  }
                  className="mt-1 h-5 w-5 shrink-0 accent-soma-800"
                />
                Autorizo o Endo + a manter esta agenda e tentar enviar um aviso genérico no horário escolhido. Posso desligar a agenda nesta tela.
              </label>
              <p className="mt-3 text-xs leading-5 text-soma-600">
                Os lembretes são opcionais. Ao ativá-los, o Endo + guarda sua agenda, o registro do seu consentimento e dados técnicos dos aparelhos autorizados, para enviar avisos genéricos, sem informações de saúde. Ao desligar a agenda, todos os aparelhos são removidos do envio. Os registros de entrega são apagados após 90 dias.
              </p>
            </Card>

            <Feedback error={error} message={message} />
            <PrimaryButton type="submit" disabled={pending}>
              {pending
                ? 'Aguarde...'
                : schedule.enabled
                  ? 'Salvar e ativar agenda'
                  : 'Salvar alterações'}
            </PrimaryButton>
          </form>

          <Card className="mt-5">
            <div className="flex items-center gap-3">
              <Smartphone size={21} aria-hidden="true" className="text-soma-600" />
              <h2 className="font-semibold">Notificações neste aparelho</h2>
            </div>
            <p className="mt-3 text-sm leading-6 text-soma-600">
              A autorização deste aparelho é separada da agenda. O aviso é genérico e não inclui dados de saúde. A entrega pode depender da conexão, do navegador e das configurações do aparelho.
            </p>
            {appleMobile && !standalone && (
              <div className="mt-4 rounded-xl bg-soma-100 p-4 text-sm leading-6 text-soma-800">
                <p className="font-semibold">Para usar no iPhone</p>
                <p className="mt-1">
                  Web Push requer iOS 16.4 ou posterior e o Endo + adicionado à Tela de Início. No Safari, a partir desta tela, toque em Compartilhar, escolha Adicionar à Tela de Início e abra o app pelo novo ícone antes de ativar.
                </p>
              </div>
            )}
            {appleMobile &&
              standalone &&
              window.Notification?.permission === 'denied' && (
              <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm leading-5 text-amber-900">
                A permissão está bloqueada. Abra os Ajustes do iPhone, localize Endo + em Notificações e permita os avisos.
              </p>
            )}
            {workerState === 'unavailable' && (
              <p role="status" className="mt-3 text-sm text-soma-600">
                {remindersHomologationEnabled
                  ? 'Este navegador não conseguiu preparar notificações nesta prévia.'
                  : 'Este navegador não conseguiu preparar notificações.'}
              </p>
            )}
            {!reminderVapidPublicKey && (
              <p className="mt-3 text-sm leading-5 text-soma-600">
                {remindersHomologationEnabled
                  ? 'A chave pública de notificações ainda não foi configurada para a homologação. Nenhuma permissão será solicitada até essa configuração.'
                  : 'As notificações ainda não estão disponíveis.'}
              </p>
            )}
            {hasLocalSubscription && (
              <p className="mt-3 rounded-xl bg-soma-100 p-3 text-sm text-soma-800">
                {remindersHomologationEnabled
                  ? 'Este navegador tem uma assinatura local. Para vinculá-la a esta conta fictícia, confirme a autorização abaixo e toque em ativar.'
                  : 'Este navegador tem uma assinatura local. Para vinculá-la à sua conta, confirme a autorização abaixo e toque em ativar.'}
              </p>
            )}
            <label className="mt-4 flex items-start gap-3 text-sm leading-6 text-soma-700">
              <input
                type="checkbox"
                checked={deviceConsent}
                disabled={pending || !savedSchedule?.enabled}
                onChange={(event) => setDeviceConsent(event.target.checked)}
                className="mt-1 h-5 w-5 shrink-0 accent-soma-800"
              />
              Autorizo este aparelho a receber avisos genéricos. Posso desativá-los aqui, sem desligar os outros aparelhos.
            </label>
            {savedSchedule?.enabled ? (
              <PrimaryButton
                type="button"
                onClick={activateDevice}
                disabled={
                  pending ||
                  !deviceConsent ||
                  workerState !== 'ready' ||
                  !reminderVapidPublicKey ||
                  (appleMobile && !standalone)
                }
                className="mt-4 gap-2"
              >
                <Bell size={18} aria-hidden="true" />
                {hasLocalSubscription
                  ? 'Confirmar neste aparelho'
                  : 'Ativar notificações neste aparelho'}
              </PrimaryButton>
            ) : (
              <p className="mt-4 text-sm text-soma-600">
                Ative primeiro a agenda para depois autorizar notificações neste aparelho.
              </p>
            )}
            {hasLocalSubscription && (
              <button
                type="button"
                onClick={disableDevice}
                disabled={pending}
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl border border-soma-200 bg-white px-4 py-3 font-semibold text-soma-800 disabled:opacity-50"
              >
                <BellOff size={18} aria-hidden="true" />
                Desativar só neste aparelho
              </button>
            )}
            <p className="mt-4 text-xs leading-5 text-soma-600">
              Status do serviço de notificações: {workerState === 'ready' ? 'preparado' : workerState === 'unavailable' ? 'indisponível' : 'preparando'}.
            </p>
          </Card>
        </>
      )}
    </>
  )
}
