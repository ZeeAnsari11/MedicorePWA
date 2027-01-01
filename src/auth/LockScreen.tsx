import { useEffect, useState, type FormEvent } from 'react'
import { authStore } from './auth-store'
import { FieldError, ghostBtn, inputCls, primaryBtn, Screen } from './ui'

export default function LockScreen({ username }: { username: string }) {
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [retryAt, setRetryAt] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (retryAt <= Date.now()) return
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [retryAt])

  const waitSecs = Math.max(0, Math.ceil((retryAt - now) / 1000))

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const res = await authStore.unlock(pin)
    setBusy(false)
    setPin('')
    if (res.ok) return
    if (res.reason === 'cooldown') {
      setRetryAt(Date.now() + res.retryAfterMs)
      setNow(Date.now())
      setError('Too many attempts. Please wait.')
    } else if (res.reason === 'locked_out') {
      setError('Too many wrong PINs. Sign in with your password to continue.')
    } else {
      setError(`Wrong PIN. ${res.attemptsBeforeCooldown} attempt(s) left before a delay.`)
    }
  }

  return (
    <Screen title="Locked" subtitle={`Enter the PIN for ${username} to unlock this device.`}>
      <form onSubmit={submit} className="space-y-4">
        <input
          aria-label="PIN"
          className={`${inputCls} secret-input text-center tracking-widest`}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          data-lpignore="true"
          data-1p-ignore
          autoFocus
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
        />
        {error && <FieldError>{error}</FieldError>}
        <button className={primaryBtn} disabled={busy || waitSecs > 0 || pin.length === 0}>
          {waitSecs > 0 ? `Try again in ${waitSecs}s` : 'Unlock'}
        </button>
        <button type="button" className={ghostBtn} onClick={() => authStore.startReauth()}>
          Sign in with password instead
        </button>
        <button type="button" className={ghostBtn} onClick={() => authStore.startPinReset()}>
          Forgot PIN? Reset it
        </button>
      </form>
      <p className="text-xs text-neutral-500">
        The PIN only locks this device. It does not replace signing in to the server.
      </p>
    </Screen>
  )
}
