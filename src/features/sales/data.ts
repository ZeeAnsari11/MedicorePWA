import { useMemo } from 'react'
import { authStore } from '@/auth/auth-store'
import type { OutboxOp, UserDb } from '@/db'
import { cacheKey, readCache } from '@/offline/cache'
import { useApiQuery } from '@/offline/query'
import type { QueuedPayload } from '@/offline/replay-transport'
import { currentScope } from '@/sync/runtime'
import { useLiveQuery } from 'dexie-react-hooks'
import type { Batch } from './lines'

/** One request returns every in-stock batch; saved ahead of time so a sale can be made offline. */
export const ALL_STOCK = { path: '/inventory/expiring', params: { withinDays: 36500 } }

/** Batches of one product (the web's `useProductBatches`), falling back to the saved all-stock list when offline. */
export function useProductBatches(productId: string | null, branch: string | null) {
  const scope = branch ?? currentScope()
  return useApiQuery<Batch[]>(productId ? `/inventory/${productId}/batches` : null, undefined, {
    branch,
    fallback: async (db: UserDb) => {
      const all = await readCache<Batch[]>(db, cacheKey(scope, ALL_STOCK.path, ALL_STOCK.params))
      return all ? all.body.filter((b) => b.productId === productId) : undefined
    },
  })
}

/** Unconfirmed requests of one kind made on this device (e.g. 'sales.create'), oldest first. */
export function usePendingOps(entity: string, type?: string): OutboxOp[] {
  const db = authStore.db()
  const ops = useLiveQuery(async () => (db ? (await db.outbox.list()).filter((o) => o.entity === entity && o.status !== 'applied' && (!type || o.type === type)) : []), [db, entity, type])
  return useMemo(() => ops ?? [], [ops])
}

export const bodyOf = <T = Record<string, unknown>>(op: OutboxOp): T => ((op.payload as QueuedPayload).request.body ?? {}) as T
