import { useEffect, type ReactNode } from 'react'
import { LoadingState, ErrorState } from '@/components/ui/States'
import { useOnline } from '@/hooks/useOnline'
import { authStore, useAuth } from './auth-store'
import LockScreen from './LockScreen'
import LoginPage from './LoginPage'
import PinSetup from './PinSetup'
import { useIdleLock } from './useIdleLock'

export default function AuthGate({ children }: { children: ReactNode }) {
  const { phase, record, token, fatalError } = useAuth()
  const online = useOnline()
  const unlocked = phase === 'active' || phase === 'limited'
  useIdleLock(unlocked && !!record)

  // Keep the permission snapshot fresh whenever we are signed in and online.
  const signedIn = phase === 'active' && !!token
  useEffect(() => {
    if (!signedIn || !online) return
    const ctrl = new AbortController()
    authStore.refreshMe(ctrl.signal).catch(() => {
      /* offline or expired: the 401 hook already records expiry; keep the cached snapshot */
    })
    return () => ctrl.abort()
  }, [signedIn, online])

  switch (phase) {
    case 'booting':
      return <LoadingState label="Opening your data…" />
    case 'fatal':
      return <ErrorState title="Local storage unavailable" detail={fatalError ?? undefined} />
    case 'signedOut':
      return <LoginPage />
    case 'reauth':
      return <LoginPage lockedUsername={record?.username} />
    case 'needsPinSetup':
      return <PinSetup />
    case 'locked':
      return <LockScreen username={record?.username ?? ''} />
    default:
      return <>{children}</>
  }
}
