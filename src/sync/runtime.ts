import { useEffect, useSyncExternalStore } from 'react'
import { authStore, useAuth } from '@/auth/auth-store'
import { isAdmin } from '@/auth/permissions'
import { invalidateApi } from '@/offline/invalidate'
import { warmCache, warmProductBatches } from '@/offline/warm'
import { syncStatusStore } from '@/stores/sync-status'
import { SyncEngine } from './engine'
import { restReplayTransport } from '@/offline/replay-transport'
import type { SyncTransport } from './transport'

let engine: SyncEngine | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

/** Queued writes are replayed against the existing REST API (docs/PLAN.md §1). */
let transport: SyncTransport = restReplayTransport
export const setSyncTransport = (t: SyncTransport) => {
  transport = t
}

/** The engine for the signed-in account, or null. One engine per tenant+user database. */
export const useSyncEngine = (): SyncEngine | null =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => engine,
  )

/** Branch scope of what this user reads: admins follow their branch selector, everyone else is pinned to their branch. */
export function currentScope(): string {
  const r = authStore.get().record
  if (!r) return 'all'
  return (isAdmin(r) ? r.selectedBranch : r.branchId) ?? 'all'
}

/** Mount once inside the authenticated shell. Starts the engine while the user is active, stops it otherwise. */
export function useSyncRuntime(): void {
  const { phase, record } = useAuth()
  const userId = record?.userId
  const tenantId = record?.tenantId
  useEffect(() => {
    const db = authStore.db()
    if ((phase !== 'active' && phase !== 'limited') || !db || !userId || !tenantId) return
    const e = new SyncEngine({
      db,
      account: { tenantId, userId },
      transport,
      pullCollections: [],
      hasAuth: () => !!authStore.get().token,
      scope: currentScope,
      // A finished pass may have changed server data (confirmed writes): every open screen re-reads.
      setStatus: (p) => {
        syncStatusStore.set(p)
        if (p.syncing === false) invalidateApi()
      },
    })
    engine = e
    emit()
    e.start()
    // Download the lists the offline screens need now, again on reconnect, and every 10 minutes while open.
    const warm = () => void warmCache(db).then(() => warmProductBatches(db))
    warm()
    window.addEventListener('online', warm)
    const timer = setInterval(warm, 10 * 60_000)
    return () => {
      window.removeEventListener('online', warm)
      clearInterval(timer)
      e.stop()
      if (engine === e) engine = null
      emit()
    }
  }, [phase, userId, tenantId])
}
