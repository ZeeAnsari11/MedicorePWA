import { useSyncExternalStore } from 'react'

/**
 * UI-facing sync summary. `syncing` and `lastSyncedAt` are written only by the sync engine; the counts mirror the outbox.
 * `pending` = ops saved on this device and not yet acknowledged by the server.
 * `needsAttention` = ops rejected/blocked that require a user decision.
 */
export type SyncStatus = {
  pending: number
  needsAttention: number
  syncing: boolean
  lastSyncedAt: number | null
}

let state: SyncStatus = { pending: 0, needsAttention: 0, syncing: false, lastSyncedAt: null }
const listeners = new Set<() => void>()

export const syncStatusStore = {
  get: () => state,
  set(patch: Partial<SyncStatus>) {
    state = { ...state, ...patch }
    listeners.forEach((l) => l())
  },
  subscribe(l: () => void) {
    listeners.add(l)
    return () => listeners.delete(l)
  },
}

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(syncStatusStore.subscribe, syncStatusStore.get)
}
