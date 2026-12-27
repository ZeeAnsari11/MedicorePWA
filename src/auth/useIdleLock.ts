import { useEffect } from 'react'
import { authStore } from './auth-store'
import { IDLE_MS, markActive } from './token-session'

const HIDDEN_MS = 60_000

/** Locks after inactivity, or after the app has been in the background for a while. */
export function useIdleLock(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    let idle = setTimeout(() => authStore.lock(), IDLE_MS)
    let hiddenAt: number | null = null

    markActive()
    let lastMark = Date.now()
    const reset = () => {
      if (Date.now() - lastMark > 5_000) { markActive(); lastMark = Date.now() }
      clearTimeout(idle)
      idle = setTimeout(() => authStore.lock(), IDLE_MS)
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') hiddenAt = Date.now()
      else {
        if (hiddenAt !== null && Date.now() - hiddenAt > HIDDEN_MS) authStore.lock()
        hiddenAt = null
        reset()
      }
    }

    const events = ['pointerdown', 'keydown', 'touchstart'] as const
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }))
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', () => markActive())
    return () => {
      clearTimeout(idle)
      events.forEach((e) => window.removeEventListener(e, reset))
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [enabled])
}
