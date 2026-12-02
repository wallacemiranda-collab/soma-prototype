import { createContext, useContext, useEffect, useState } from 'react'
import { demoSession, demoStore } from '../lib/demoStore'
import { clinicalPreviewStore } from '../lib/clinicalPreviewStore'
import { reminderPreviewStore } from '../lib/reminderPreview'
import { doctorDemoEnabled } from '../config/doctorDemo.js'
import { doctorDemoSession, doctorDemoStore } from '../lib/doctorDemoStore.js'
import {
  getCurrentSession,
  onAuthStateChange,
  signInWithEmail,
  signInWithGoogle,
  signOut as endSession,
  signUpWithEmail,
} from '../services/authService'

const AuthContext = createContext(null)

function clearDemonstration() {
  demoStore.clear()
  doctorDemoStore.clear()
  clinicalPreviewStore.clear()
  reminderPreviewStore.clear()
}

export function AuthProvider({ children }) {
  const [restoredDoctorDemo] = useState(() => doctorDemoStore.read())
  const [restoredDemo] = useState(
    () => !restoredDoctorDemo && Boolean(demoStore.read()),
  )
  const [session, setSession] = useState(() =>
    restoredDoctorDemo
      ? doctorDemoSession()
      : restoredDemo
        ? demoSession()
        : null,
  )
  const [isLoading, setIsLoading] = useState(true)
  const [isDemo, setIsDemo] = useState(restoredDemo || restoredDoctorDemo)
  const [isDoctorDemo, setIsDoctorDemo] = useState(restoredDoctorDemo)
  const [accessMode, setMode] = useState(() => {
    try {
      return sessionStorage.getItem('endo-access-mode') === 'doctor'
        ? 'doctor'
        : 'patient'
    } catch {
      return 'patient'
    }
  })

  function setAccessMode(value) {
    const mode = value === 'doctor' ? 'doctor' : 'patient'
    setMode(mode)
    try {
      sessionStorage.setItem('endo-access-mode', mode)
    } catch {
      // This is only a navigation preference, never an authorization claim.
    }
  }

  useEffect(() => {
    let active = true
    let eventReceived = false
    function applySession(nextSession, event = 'INITIAL_SESSION') {
      if (!active) return
      if (nextSession || event !== 'INITIAL_SESSION') {
        clearDemonstration()
        setSession(nextSession)
        setIsDemo(false)
        setIsDoctorDemo(false)
      } else {
        const doctorDemo = doctorDemoStore.read()
        const demo = !doctorDemo && Boolean(demoStore.read())
        setSession(
          doctorDemo
            ? doctorDemoSession()
            : demo
              ? demoSession()
              : null,
        )
        setIsDemo(demo || doctorDemo)
        setIsDoctorDemo(doctorDemo)
      }
      setIsLoading(false)
    }
    const subscription = onAuthStateChange((nextSession, event) => {
      eventReceived = true
      applySession(nextSession, event)
    })
    getCurrentSession()
      .then(({ session: current }) => {
        if (!eventReceived) applySession(current)
      })
      .catch(() => {
        if (!eventReceived) applySession(null)
      })
      .finally(() => {
        if (active) setIsLoading(false)
      })
    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [])

  async function signIn(email, password) {
    const result = await signInWithEmail(email, password)
    if (!result.error && result.data?.session) {
      clearDemonstration()
      setIsDemo(false)
      setIsDoctorDemo(false)
      setSession(result.data.session)
    }
    return result
  }

  async function signUp(email, password, fullName) {
    const result = await signUpWithEmail(email, password, fullName)
    if (result.error) return result
    if (result.data?.session) {
      clearDemonstration()
      setIsDemo(false)
      setIsDoctorDemo(false)
      setSession(result.data.session)
    }
    return { ...result, needsEmailConfirmation: !result.data?.session }
  }

  async function signOut() {
    const result = isDemo ? { error: null } : await endSession()
    if (!result.error) {
      clearDemonstration()
      setSession(null)
      setIsDemo(false)
      setIsDoctorDemo(false)
    }
    return result
  }

  function startDemo() {
    doctorDemoStore.clear()
    clinicalPreviewStore.clear()
    reminderPreviewStore.clear()
    demoStore.start()
    setIsDemo(true)
    setIsDoctorDemo(false)
    setSession(demoSession())
  }

  function startDoctorDemo() {
    if (!doctorDemoEnabled) return false
    demoStore.clear()
    clinicalPreviewStore.clear()
    reminderPreviewStore.clear()
    doctorDemoStore.start()
    setIsDemo(true)
    setIsDoctorDemo(true)
    setSession(doctorDemoSession())
    return true
  }

  return (
    <AuthContext.Provider
      value={{
        session,
        user: session?.user ?? null,
        isAuthenticated: Boolean(session?.user),
        isLoading,
        isDemo,
        isDoctorDemo,
        accessMode,
        setAccessMode,
        signIn,
        signUp,
        signOut,
        startDemo,
        startDoctorDemo,
        signInGoogle: signInWithGoogle,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used within AuthProvider')
  return context
}
