import { Chrome, Eye, EyeOff } from 'lucide-react'
import { useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import BrandMark from '../components/BrandMark'
import { Feedback, FormField, PrimaryButton } from '../components/ui'
import { useAuth } from '../contexts/AuthContext'
import {
  isGoogleAuthEnabled,
  isSupabaseConfigured,
} from '../lib/supabaseClient'
import {
  isPasswordPolicyError,
  meetsPasswordRequirements,
  PASSWORD_REQUIREMENTS_MESSAGE,
} from '../lib/passwordRequirements'
import { requestPasswordReset } from '../services/authService'
import { homologationEnabled } from '../config/homologation'
import { phase3Preview } from '../config/phase3Preview'
import { doctorDemoEnabled } from '../config/doctorDemo.js'

export default function Login() {
  const navigate = useNavigate()
  const location = useLocation()
  const {
    signIn,
    signUp,
    signInGoogle,
    startDemo,
    startDoctorDemo,
    isDemo,
    isDoctorDemo,
    isAuthenticated,
    isLoading,
    accessMode,
    setAccessMode,
  } = useAuth()
  const [mode, setMode] = useState(() =>
    !homologationEnabled &&
    new URLSearchParams(location.search).get('modo') === 'cadastro'
      ? 'signup'
      : 'signin',
  )
  const requested = location.state?.from?.pathname
  const requestedDoctor =
    /^\/(?:medico|profissional)(?:\/pacientes\/[a-f0-9-]+(?:\/cuidados)?)?$/.test(
      requested ?? '',
    )
  const selection = new URLSearchParams(location.search).get('acesso')
  const selectedMode =
    requestedDoctor || ['medico', 'profissional'].includes(selection)
      ? 'doctor'
      : selection === 'paciente' || requested
        ? 'patient'
        : accessMode
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [visible, setVisible] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const destination = [
    '/home',
    '/evolucao',
    '/habitos',
    '/educacao',
    '/perfil',
    '/registro',
    '/compartilhar',
    '/cuidados',
    ...(phase3Preview.allowed ? ['/lembretes'] : []),
  ].includes(requested)
    ? requested
    : requestedDoctor
      ? requested
      : selectedMode === 'doctor'
        ? '/profissional'
        : '/home'

  if (!isLoading && isAuthenticated)
    return (
      <Navigate
        to={isDoctorDemo ? '/profissional' : isDemo ? '/home' : destination}
        replace
      />
    )

  function changeMode(next) {
    setMode(next)
    setError('')
    setMessage('')
    setPassword('')
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (pending || !isSupabaseConfigured) return
    setError('')
    setMessage('')
    if (mode === 'signup' && !meetsPasswordRequirements(password)) {
      setError(PASSWORD_REQUIREMENTS_MESSAGE)
      return
    }
    setPending(true)
    setAccessMode(selectedMode)
    try {
      const result =
        mode === 'signup'
          ? await signUp(email, password, name)
          : mode === 'forgot'
            ? await requestPasswordReset(email)
            : await signIn(email, password)
      if (result.error) throw result.error
      if (mode === 'forgot') {
        setMessage(
          'Se houver uma conta com este e-mail, você receberá um link para redefinir a senha.',
        )
        return
      }
      if (result.needsEmailConfirmation) {
        changeMode('signin')
        setMessage(
          'Confira seu e-mail para confirmar o cadastro. Depois, entre com sua senha.',
        )
        return
      }
      navigate(destination, { replace: true })
    } catch (submitError) {
      setError(
        isPasswordPolicyError(submitError)
          ? mode === 'signin'
            ? `${PASSWORD_REQUIREMENTS_MESSAGE} Se esta é uma conta existente, use "Esqueci minha senha" para atualizá-la.`
            : PASSWORD_REQUIREMENTS_MESSAGE
          : 'Não foi possível concluir. Confira os dados e tente novamente.',
      )
    } finally {
      setPending(false)
    }
  }

  async function handleGoogle() {
    setError('')
    setAccessMode(selectedMode)
    setPending(true)
    try {
      const result = await signInGoogle()
      if (result.error) throw result.error
    } catch {
      setError('Não foi possível conectar ao Google. Tente novamente.')
      setPending(false)
    }
  }

  return (
    <div className="app-backdrop min-h-dvh">
      <main className="mx-auto min-h-dvh max-w-[430px] bg-mist px-6 pb-10 pt-8">
        <Link to="/" className="inline-flex rounded-xl">
          <BrandMark compact />
        </Link>
        <h1 className="mt-10 text-3xl font-semibold text-soma-900">
          {mode === 'signup'
            ? 'Crie sua conta'
            : mode === 'forgot'
              ? 'Recuperar acesso'
              : 'Seu cuidado continua aqui'}
        </h1>
        <p className="mt-3 text-sm leading-6 text-soma-600">
          {mode === 'forgot'
            ? 'Informe o e-mail da sua conta para receber um link de recuperação.'
            : 'Entre para registrar sua rotina e acompanhar sua evolução.'}
        </p>
        {homologationEnabled && (
          <p className="mt-4 rounded-xl bg-soma-100 p-4 text-sm text-soma-800">
            Use somente os acessos fictícios fornecidos para esta revisão.
            Cadastro, recuperação de senha e Google estão desativados nesta
            prévia.
          </p>
        )}
        {!isSupabaseConfigured && (
          <p
            role="status"
            className="mt-6 rounded-2xl bg-soma-100 p-4 text-sm text-soma-800"
          >
            O acesso às contas ainda não está disponível. Por enquanto, você
            pode conhecer a demonstração com dados fictícios.
          </p>
        )}
        <form onSubmit={handleSubmit} className="mt-7 space-y-4">
          <fieldset disabled={pending}>
            <legend className="mb-3 text-sm font-semibold text-soma-800">
              Como você quer entrar?
            </legend>
            <div className="grid grid-cols-2 gap-3">
              {[
                ['patient', 'Sou paciente', 'paciente'],
                ['doctor', 'Sou profissional de saúde', 'profissional'],
              ].map(([value, label, query]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={selectedMode === value}
                  onClick={() => {
                    setAccessMode(value)
                    navigate(
                      `/login?acesso=${query}${mode === 'signup' ? '&modo=cadastro' : ''}`,
                      { replace: true },
                    )
                  }}
                  className={`rounded-xl border px-3 py-3 font-semibold ${selectedMode === value ? 'border-soma-800 bg-soma-100 text-soma-900' : 'border-soma-200 bg-white text-soma-600'}`}
                >
                  {label}
                </button>
              ))}
            </div>
            {selectedMode === 'doctor' && (
              <p className="mt-3 text-xs leading-5 text-soma-600">
                Área profissional. Cada paciente decide se e por quanto tempo
                compartilha sua evolução.
              </p>
            )}
          </fieldset>
          {mode === 'signup' && (
            <FormField
              label="Nome completo"
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoComplete="name"
              required
              maxLength={100}
              disabled={pending || !isSupabaseConfigured}
            />
          )}
          <FormField
            label="E-mail"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoComplete="email"
            required
            disabled={pending || !isSupabaseConfigured}
          />
          {mode !== 'forgot' && (
            <div>
              <FormField
                label="Senha"
                type={visible ? 'text' : 'password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete={
                  mode === 'signup' ? 'new-password' : 'current-password'
                }
                required
                disabled={pending || !isSupabaseConfigured}
              />
              <button
                type="button"
                onClick={() => setVisible(!visible)}
                aria-pressed={visible}
                className="mt-2 flex items-center gap-2 py-1 text-xs text-soma-600"
              >
                {visible ? <EyeOff size={16} /> : <Eye size={16} />}
                {visible ? 'Ocultar senha' : 'Mostrar senha'}
              </button>
              {mode === 'signup' && (
                <p className="mt-2 text-xs text-soma-600">
                  {PASSWORD_REQUIREMENTS_MESSAGE}
                </p>
              )}
            </div>
          )}
          <Feedback error={error} message={message} />
          <PrimaryButton
            type="submit"
            disabled={pending || isLoading || !isSupabaseConfigured}
          >
            {pending
              ? 'Aguarde...'
              : mode === 'signup'
                ? 'Criar conta'
                : mode === 'forgot'
                  ? 'Enviar link'
                  : 'Entrar'}
          </PrimaryButton>
        </form>
        {mode === 'signin' && !homologationEnabled && (
          <button
            onClick={() => changeMode('forgot')}
            className="mt-4 w-full py-2 text-center text-sm font-semibold text-soma-600"
          >
            Esqueci minha senha
          </button>
        )}
        {isGoogleAuthEnabled && (
          <button
            type="button"
            onClick={handleGoogle}
            disabled={pending || isLoading}
            className="mt-6 flex w-full items-center justify-center gap-3 rounded-2xl border border-soma-200 bg-white py-4 font-semibold text-soma-800 disabled:opacity-50"
          >
            <Chrome size={20} />
            Continuar com Google
          </button>
        )}
        {!homologationEnabled && (
          <p className="mt-7 text-center text-sm text-soma-600">
            {mode === 'signin' ? 'Ainda não tem conta? ' : 'Já tem conta? '}
            <button
              disabled={pending}
              onClick={() =>
                changeMode(mode === 'signin' ? 'signup' : 'signin')
              }
              className="py-2 font-semibold text-soma-800"
            >
              {mode === 'signin' ? 'Criar conta' : 'Entrar'}
            </button>
          </p>
        )}
        <div className="mt-7 border-t border-soma-100 pt-6 text-center">
          <button
            disabled={pending || isLoading}
            onClick={() => {
              startDemo()
              setAccessMode('patient')
              navigate('/home', { replace: true })
            }}
            className="py-2 font-semibold text-soma-600 disabled:opacity-50"
          >
            Explorar demonstração
          </button>
          <p className="mt-1 text-xs text-soma-600">
            Dados fictícios. Nenhum cadastro necessário.
          </p>
          {doctorDemoEnabled && selectedMode === 'doctor' && mode === 'signin' && (
            <div className="mt-5 rounded-2xl border border-soma-200 bg-white p-4 text-left">
              <p className="text-sm leading-6 text-soma-600">
                Veja a área profissional com três pacientes fictícios. Esta prévia não acessa nem altera dados de pacientes reais.
              </p>
              <PrimaryButton
                type="button"
                className="mt-4 w-full"
                disabled={pending || isLoading}
                onClick={() => {
                  if (!startDoctorDemo()) return
                  setAccessMode('doctor')
                  navigate('/profissional', { replace: true })
                }}
              >
                Explorar demonstração profissional
              </PrimaryButton>
            </div>
          )}
        </div>
      </main>
    </div>
  )
}
