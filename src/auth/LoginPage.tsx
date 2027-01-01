import { useState, type FormEvent } from 'react'
import { ApiError } from '@/api/client'
import { useOnline } from '@/hooks/useOnline'
import { authStore, LoginError } from './auth-store'
import { FieldError, ghostBtn, inputCls, primaryBtn, Screen } from './ui'

function describe(e: unknown): string {
  if (e instanceof LoginError) return e.message
  if (e instanceof ApiError) {
    if (e.isNetwork) return 'Cannot reach the server. Signing in needs a connection.'
    if (e.status === 401) return 'Invalid username or password.'
    if (e.status === 403) return e.message || 'This account or organization is not allowed to sign in.'
    return e.message
  }
  return 'Sign-in failed. Please try again.'
}

/** `lockedUsername` is set when re-authenticating to sync existing local data as the same user. */
export default function LoginPage({ lockedUsername }: { lockedUsername?: string }) {
  const online = useOnline()
  const [username, setUsername] = useState(lockedUsername ?? '')
  const [password, setPassword] = useState('')
  const [organization, setOrganization] = useState('')
  const [showOrg, setShowOrg] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await authStore.login({ username, password, organization })
    } catch (err) {
      if (err instanceof LoginError && err.code === 'org_required') setShowOrg(true)
      setError(describe(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen
      title={lockedUsername ? 'Sign in to sync' : 'Sign in'}
      subtitle={lockedUsername ? 'Your changes stay on this device until you sign in again.' : undefined}
    >
      {!online && <FieldError>You are offline. Signing in needs a connection.</FieldError>}
      <form onSubmit={submit} className="space-y-4">
        <label className="block text-sm">
          Username
          <input
            className={inputCls}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            data-lpignore="true"
            data-1p-ignore
            autoCapitalize="none"
            value={username}
            readOnly={!!lockedUsername}
            onChange={(e) => setUsername(e.target.value)}
            required
          />
        </label>
        <label className="block text-sm">
          Password
          <input
            className={`${inputCls} ${showPassword ? '' : 'secret-input'}`}
            type="text"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            data-lpignore="true"
            data-1p-ignore
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-5" checked={showPassword} onChange={(e) => setShowPassword(e.target.checked)} />
          Show password
        </label>
        {showOrg && (
          <label className="block text-sm">
            Organization code
            <input className={inputCls} autoCapitalize="none" value={organization} onChange={(e) => setOrganization(e.target.value)} required />
          </label>
        )}
        {error && <FieldError>{error}</FieldError>}
        <button className={primaryBtn} disabled={busy || !online}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        {lockedUsername && (
          <button type="button" className={ghostBtn} onClick={() => authStore.cancelReauth()}>
            Keep working offline
          </button>
        )}
      </form>
    </Screen>
  )
}
