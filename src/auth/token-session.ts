/**
 * The access token is kept in localStorage so closing and reopening the app (also with no connection) does not sign the
 * user out for as long as the token itself is valid (24 hours from sign-in). It is never written to the device database,
 * is removed on sign-out or when the server rejects it, and is ignored once its expiry has passed. A user with a PIN still
 * meets the lock screen first.
 */
const KEY = 'medicore.session-token'
const MARGIN_SECONDS = 30

/** The token's `exp` claim in seconds, or null when it cannot be read. */
export function tokenExpiry(token: string): number | null {
  try {
    const payload = token.split('.')[1]
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/'))
    const exp = (JSON.parse(json) as { exp?: unknown }).exp
    return typeof exp === 'number' ? exp : null
  } catch {
    return null
  }
}

export const isUsable = (token: string, nowSeconds = Date.now() / 1000) => {
  const exp = tokenExpiry(token)
  return exp !== null && exp - MARGIN_SECONDS > nowSeconds
}

export function saveToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(KEY, token)
    else localStorage.removeItem(KEY)
  } catch {
    /* storage unavailable: the user signs in again after a refresh */
  }
}

export function loadToken(): string | null {
  try {
    const t = localStorage.getItem(KEY)
    if (t && isUsable(t)) return t
    if (t) localStorage.removeItem(KEY)
  } catch {
    /* ignore */
  }
  return null
}

const UNLOCKED_KEY = 'medicore.unlocked-session'
export const IDLE_MS = 5 * 60_000

/**
 * Remembers, for this tab only (sessionStorage survives a page refresh but not closing the app), that the user is past the
 * lock screen, so refreshing the page keeps them where they are. Cleared when the app locks.
 */
export function markUnlocked(on: boolean): void {
  try {
    if (on) sessionStorage.setItem(UNLOCKED_KEY, '1')
    else sessionStorage.removeItem(UNLOCKED_KEY)
  } catch {
    /* storage unavailable: a refresh locks as before */
  }
}

export function wasUnlockedThisSession(): boolean {
  try {
    return sessionStorage.getItem(UNLOCKED_KEY) === '1'
  } catch {
    return false
  }
}
