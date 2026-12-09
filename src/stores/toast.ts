import { useSyncExternalStore } from 'react'

export type ToastItem = { id: number; kind: 'success' | 'error'; text: string }

let items: ToastItem[] = []
let nextId = 1
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

const DURATION_MS = 4000
function push(kind: ToastItem['kind'], text: string) {
  const id = nextId++
  items = [...items, { id, kind, text }]
  emit()
  setTimeout(() => dismiss(id), DURATION_MS)
}
export function dismiss(id: number) {
  items = items.filter((t) => t.id !== id)
  emit()
}

/** Short messages that fade by themselves, like the web app's toasts. */
export const toast = { success: (text: string) => push('success', text), error: (text: string) => push('error', text) }

export const useToasts = () =>
  useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => items)
