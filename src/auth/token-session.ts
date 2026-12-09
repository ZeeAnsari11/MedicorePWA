/**
 * The access token is kept in sessionStorage (this tab only) so a page refresh does not sign the user out. It is never
 * written to the device database, is dropped when the tab closes, and is ignored once its expiry has passed.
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
    if (token) sessionStorage.setItem(KEY, token)
    else sessionStorage.removeItem(KEY)
  } catch {
    /* storage unavailable: the user signs in again after a refresh */
  }
}

export function loadToken(): string | null {
  try {
    const t = sessionStorage.getItem(KEY)
    if (t && isUsable(t)) return t
    if (t) sessionStorage.removeItem(KEY)
  } catch {
    /* ignore */
  }
  return null
}
