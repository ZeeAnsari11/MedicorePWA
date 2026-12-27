import { apiFetch } from '@/api/client'
import { authStore } from '@/auth/auth-store'
import { can } from '@/auth/permissions'
import type { UserDb } from '@/db'
import { currentScope } from '@/sync/runtime'
import { cacheKey, readCache, withQuery, writeCache } from './cache'

/**
 * GET endpoints downloaded in the background so their screens (and the forms that use them) work offline. Same paths and
 * queries the screens use, so the screen finds exactly this copy. `anyOf` = the permission keys that allow the call
 * (the server decides; this only avoids pointless 403s). Each module adds its own entries as it is built.
 */
export type WarmEntry = {
  path: string
  params?: Record<string, string | number | boolean>
  anyOf?: string[]
  /** The screen adds `branchId` when an admin has picked one branch (`useBranchScope`), so the saved copy must too. */
  scoped?: boolean
}

export const WARM_ENDPOINTS: WarmEntry[] = [
  // Licence status: the banner and the licence check must also work with no connection.
  { path: '/license/status' },
  { path: '/branches', anyOf: ['branches:read', 'purchases:create', 'sales:create', 'inventory:adjust'] },
  { path: '/customers', anyOf: ['customers:read', 'sales:create'] },
  { path: '/locations/cities', anyOf: ['locations:read', 'customers:read'] },
  { path: '/locations/territories', anyOf: ['locations:read', 'customers:read'] },
  { path: '/manufacturers', anyOf: ['manufacturers:read'] },
  { path: '/vendors', anyOf: ['vendors:read', 'purchases:create'] },
  { path: '/products', anyOf: ['products:read', 'purchases:create', 'sales:create', 'inventory:adjust'] },
  { path: '/categories', anyOf: ['products:read'] },
  { path: '/vendor-products/summary', anyOf: ['vendors:read', 'purchases:create'] },
  // Sales: every in-stock batch in one request (for offline selling), who can be the order booker, and the first page of invoices.
  { path: '/inventory/expiring', params: { withinDays: 36500 }, anyOf: ['inventory:read'] },
  { path: '/sales/order-bookers', anyOf: ['sales:read', 'sales:create'] },
  { path: '/sales', params: { page: 1, limit: 10 }, anyOf: ['sales:read'] },
  { path: '/purchases', params: { page: 1, limit: 10 }, anyOf: ['purchases:read'] },
  // Every other screen, with the query it opens with, so each one also works offline without being opened first.
  { path: '/sales/orders/mine', scoped: true, anyOf: ['pending_orders:read', 'sales:create'] },
  { path: '/delivery-challans', params: { status: 'OPEN' }, anyOf: ['delivery_challan:read'] },
  { path: '/accounting/accounts', anyOf: ['acc_payments:read', 'acc_general_ledger:read', 'acc_expenses:read', 'acc_journal_entries:read'] },
  { path: '/accounting/expense-categories', anyOf: ['acc_expenses:read'] },
  { path: '/accounting/expense-categories', scoped: true, anyOf: ['acc_expenses:read'] },
  { path: '/accounting/journal-entries', scoped: true, anyOf: ['acc_journal_entries:read'] },
  { path: '/accounting/assets', scoped: true, anyOf: ['acc_assets:read'] },
  { path: '/accounting/lenders', scoped: true, anyOf: ['acc_loans:read'] },
  { path: '/accounting/returns/sale', anyOf: ['acc_returns:read'] },
  { path: '/accounting/returns/purchase', anyOf: ['acc_returns:read'] },
  { path: '/reports/claim-bonus/claims', scoped: true, anyOf: ['claim_bonus:read'] },
  { path: '/reports/claim-discount/claims', scoped: true, anyOf: ['claim_discount:read'] },
  { path: '/users', anyOf: ['users:read'] },
  { path: '/roles', anyOf: ['roles:read'] },
  { path: '/company-logo', anyOf: ['configurations:read'] },
]

/** Refreshes the saved copies. Failures (offline, 403) are ignored: the old copy stays. */
export async function warmCache(db: UserDb = authStore.db()!, entries: WarmEntry[] = WARM_ENDPOINTS): Promise<number> {
  const record = authStore.get().record
  if (!db || !record || globalThis.navigator?.onLine === false) return 0
  const scope = currentScope()
  let saved = 0
  let next = 0
  // A few at a time: the lists are independent, and a screen opened meanwhile shares the request already in flight.
  const worker = async () => {
    while (next < entries.length) {
      const e = entries[next++]
      if (e.anyOf && !e.anyOf.some((k) => can(record, k))) continue
      const params = e.scoped && scope !== 'all' ? { ...e.params, branchId: scope } : e.params
      try {
        const body = await apiFetch<unknown>(withQuery(e.path, params))
        await writeCache(db, cacheKey(scope, e.path, params), body)
        saved++
      } catch {
        /* keep what we have */
      }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()])
  return saved
}

/**
 * Users who can sell but may not read the whole inventory get each product's batches one by one (a few at a time, capped),
 * so the same offline sale form works for them. Uses the products list that was just saved.
 */
export async function warmProductBatches(db: UserDb = authStore.db()!, cap = 400): Promise<number> {
  const record = authStore.get().record
  if (!db || !record || globalThis.navigator?.onLine === false) return 0
  if (!can(record, 'sales:create') || can(record, 'inventory:read')) return 0
  const scope = currentScope()
  const products = await readCache<{ id: string }[]>(db, cacheKey(scope, '/products'))
  const ids = (products?.body ?? []).slice(0, cap).map((p) => p.id)
  let saved = 0
  let next = 0
  const worker = async () => {
    while (next < ids.length) {
      const id = ids[next++]
      try {
        const path = `/inventory/${id}/batches`
        await writeCache(db, cacheKey(scope, path), await apiFetch<unknown>(path))
        saved++
      } catch {
        /* keep what we have */
      }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()])
  return saved
}
