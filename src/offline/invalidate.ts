import { useSyncExternalStore } from 'react'

/** Bumped after a write or a finished sync so every open screen re-reads its data. */
let version = 0
const listeners = new Set<() => void>()
export const invalidateApi = () => {
  version++
  listeners.forEach((l) => l())
}
export const useDataVersion = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => version,
  )
