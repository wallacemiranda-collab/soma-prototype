import { createContext, useContext, useEffect, useState } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import BrandMark from './BrandMark'
import { Feedback } from './ui'
import { useAuth } from '../contexts/AuthContext'
import { sharingRepository } from '../services/sharingService'
import { doctorDemoRepository } from '../services/doctorDemoRepository.js'

const DoctorContext = createContext(null)
export const useDoctor = () => useContext(DoctorContext)

export default function DoctorShell() {
  const { user, isDemo, isDoctorDemo } = useAuth()
  return <Workspace key={`${user.id}:${isDemo}:${isDoctorDemo}`} />
}

function Workspace() {
  const { isDemo, isDoctorDemo, signOut, setAccessMode } = useAuth()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [reload, setReload] = useState(0)
  useEffect(() => {
    let active = true
    if (isDoctorDemo) {
      setLoading(true)
      doctorDemoRepository.loadDoctor().then((value) => {
        if (active) {
          setProfile(value)
          setLoading(false)
        }
      })
      setError('')
      return () => {
        active = false
      }
    }
    if (isDemo) {
      setProfile(null)
      setLoading(false)
      return
    }
    setLoading(true)
    sharingRepository
      .loadDoctor()
      .then((value) => {
        if (active) {
          setProfile(value)
          setError('')
        }
      })
      .catch(() => {
        if (active) setError('Não foi possível carregar a área profissional.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [isDemo, isDoctorDemo, reload])
  async function leave() {
    setPending(true)
    setError('')
    try {
      const result = await signOut()
      if (result.error) throw result.error
      setAccessMode('doctor')
      navigate('/login?acesso=profissional', { replace: true })
    } catch {
      setError('Não foi possível sair. Tente novamente.')
      setPending(false)
    }
  }
  return (
    <div className="app-backdrop min-h-dvh">
      <main className="mx-auto min-h-dvh max-w-4xl bg-mist px-5 py-6 sm:px-8">
        <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <Link to="/profissional" aria-label="Endo +, área profissional">
            <BrandMark compact />
          </Link>
          <nav
            aria-label="Navegação profissional"
            className="flex flex-wrap items-center gap-4 text-sm font-semibold text-soma-700"
          >
            <Link to="/profissional">Meus pacientes</Link>
            {!isDoctorDemo && (
              <Link to="/home" onClick={() => setAccessMode('patient')}>
                Área do paciente
              </Link>
            )}
            <button type="button" disabled={pending} onClick={leave}>
              {isDemo ? 'Encerrar demonstração' : 'Sair da conta'}
            </button>
          </nav>
        </header>
        {isDoctorDemo && (
          <div className="mb-6 rounded-xl border border-soma-200 bg-soma-100 p-4 text-sm text-soma-800" role="status">
            <p className="font-semibold">Demonstração profissional · pacientes fictícios</p>
            <p className="mt-1 text-xs leading-5">
              Visualização somente para revisão. Não contém dados reais e não permite cadastro, compartilhamento nem gravação de cálculos.
            </p>
          </div>
        )}
        {isDemo && !isDoctorDemo ? (
          <Feedback message="A demonstração não permite cadastro profissional nem acesso a pacientes. Entre com sua conta para continuar." />
        ) : isDoctorDemo && pathname.endsWith('/cuidados') ? (
          <Feedback message="Os módulos clínicos não estão disponíveis na demonstração profissional." />
        ) : loading ? (
          <p role="status">Carregando área profissional...</p>
        ) : error ? (
          <>
            <Feedback error={error} />
            <button
              type="button"
              onClick={() => setReload((value) => value + 1)}
              className="mt-4 font-semibold text-soma-700"
            >
              Tentar novamente
            </button>
          </>
        ) : (
          <DoctorContext.Provider value={{ profile, setProfile }}>
            <Outlet key={pathname} />
          </DoctorContext.Provider>
        )}
      </main>
    </div>
  )
}
