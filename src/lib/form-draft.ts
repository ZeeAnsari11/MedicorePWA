import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '@/auth/auth-store'

/** A draft older than this is dropped instead of resumed (same as the web). */
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Keeps an unfinished form in this browser so leaving it and coming back resumes it. One draft per form, per user:
 * `draft:<name>:<tenant>:<user>` (the same key shape as the web). Storage can be unavailable, so every access is guarded.
 */
export function useFormDraft<T>(name: string, enabled = true) {
  const { record } = useAuth()
  const key = record ? `draft:${name}:${record.tenantId}:${record.userId}` : null
  // After an explicit Cancel the form is about to unmount: nothing may write the draft back.
  const blocked = useRef(false)

  const read = useCallback((): T | null => {
    if (!key) return null
    try {
      const raw = localStorage.getItem(key)
      if (!raw) return null
      const stored = JSON.parse(raw) as { savedAt: number; data: T }
      if (Date.now() - stored.savedAt > MAX_AGE_MS) { localStorage.removeItem(key); return null }
      return stored.data
    } catch { return null }
  }, [key])

  /** Saves the draft, or removes it when `data` is null (nothing worth keeping). */
  const write = useCallback((data: T | null) => {
    if (!key || blocked.current) return
    try {
      if (data === null) localStorage.removeItem(key)
      else localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), data }))
    } catch { /* no draft */ }
  }, [key])

  /** Removes the draft; `leaving` also stops it being written again while the form unmounts. */
  const clear = useCallback((leaving = false) => {
    if (leaving) blocked.current = true
    if (!key) return
    try { localStorage.removeItem(key) } catch { /* ignore */ }
  }, [key])

  return { enabled: enabled && !!key, read, write, clear }
}

/**
 * A create form (dialog) keeps what was typed when closed without saving and puts it back next time. `values` must be plain
 * data (never passwords). An empty form removes the draft. Call `clear()` after a successful save, and from "Discard draft".
 * `apply` receives the saved values once, when the form opens.
 */
export function useDialogDraft<T>(name: string, enabled: boolean, values: T, apply: (saved: T) => void, isEmpty: (values: T) => boolean) {
  const draft = useFormDraft<T>(name, enabled)
  const [resumed, setResumed] = useState(false)
  const [ready, setReady] = useState(false)
  const applied = useRef(apply); applied.current = apply
  const empty = useRef(isEmpty); empty.current = isEmpty

  useEffect(() => {
    if (!draft.enabled) { setReady(false); setResumed(false); return }
    const saved = draft.read()
    if (saved && !empty.current(saved)) { applied.current(saved); setResumed(true) }
    setReady(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.enabled])

  const json = JSON.stringify(values)
  useEffect(() => {
    if (!ready) return
    const current = JSON.parse(json) as T
    draft.write(empty.current(current) ? null : current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, json])

  return { resumed, clear: () => { draft.clear(); setResumed(false) } }
}
