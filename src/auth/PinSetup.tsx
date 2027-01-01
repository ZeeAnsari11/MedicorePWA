import { useState, type FormEvent } from 'react'
import { authStore } from './auth-store'
import { validatePinFormat } from './pin'
import { FieldError, ghostBtn, inputCls, primaryBtn, Screen } from './ui'

export default function PinSetup() {
  const [pin, setPin] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const formatError = validatePinFormat(pin)
    if (formatError) return setError(formatError)
    if (pin !== confirm) return setError('PINs do not match')
    setBusy(true)
    setError(null)
    try {
      await authStore.completePinSetup(pin)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the PIN')
    }
    setBusy(false)
  }

  return (
    <Screen
      title="Set a lock PIN"
      subtitle="The PIN protects data saved on this device and lets you reopen the app while offline."
    >
      <form onSubmit={submit} className="space-y-4">
        <label className="block text-sm">
          New PIN (4–12 digits)
          <input className={`${inputCls} secret-input`} type="text" inputMode="numeric" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} data-lpignore="true" data-1p-ignore value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
        </label>
        <label className="block text-sm">
          Confirm PIN
          <input className={`${inputCls} secret-input`} type="text" inputMode="numeric" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} data-lpignore="true" data-1p-ignore value={confirm}
            onChange={(e) => setConfirm(e.target.value.replace(/\D/g, ''))} />
        </label>
        {error && <FieldError>{error}</FieldError>}
        <button className={primaryBtn} disabled={busy}>Save PIN</button>
        <button type="button" className={ghostBtn} onClick={() => authStore.deferPinSetup()}>
          Skip for now
        </button>
      </form>
      <p className="text-xs text-neutral-500">
        Without a PIN you will need an internet connection and your password every time the app restarts.
        Your saved changes are never deleted either way.
      </p>
    </Screen>
  )
}
