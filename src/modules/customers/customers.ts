import { z } from 'zod'
import type { EntityRow, OutboxOp, UserDb } from '@/db'
import { newOp, uuidv7 } from '@/sync/ids'

export const COLLECTION = 'customers'

const text = (max: number) => z.string().trim().min(1, 'Required').max(max)

/** Mirrors the backend DTOs (create-customer.dto.ts / update-customer.dto.ts) so most mistakes are caught before queuing. */
export const customerInput = z.object({
  name: z.string().trim().min(2, 'At least 2 characters'),
  phone: z.string().trim().optional(),
  address: text(300),
  code: z.string().trim().max(40).optional(),
  territory: text(80),
  city: text(80),
  isDealer: z.boolean().optional(),
})
export type CustomerInput = z.infer<typeof customerInput>
export const customerPatch = customerInput.partial()
export type CustomerPatch = z.infer<typeof customerPatch>

export type Customer = CustomerInput & {
  id: string
  branchId?: string
  deleted: boolean
  /** 'local' = has changes the server has not confirmed; 'conflict' = the server has a different newer version. */
  syncState: EntityRow['syncState']
  /** Read-only, computed on the server from the ledger. */
  outstandingBalance?: number
}

export class CustomerNotFoundError extends Error {
  constructor() {
    super('That customer no longer exists on this device.')
    this.name = 'CustomerNotFoundError'
  }
}

export type Scope = { tenantId: string; userId: string; branchId?: string | null }

export const toCustomer = (r: EntityRow): Customer => ({
  ...(r.data as CustomerInput & { branchId?: string }),
  id: r.id,
  deleted: !!r.deleted,
  syncState: r.syncState,
})

/** Visible customers on this device, by name. Deleted ones are hidden, never purged here. */
export async function listCustomers(db: UserDb, search = '', branch = 'all'): Promise<Customer[]> {
  const q = search.trim().toLowerCase()
  return (await db.entities.list(COLLECTION))
    .filter((r) => !r.deleted)
    // Other branches' rows stay on the device but are not shown (pull contract §8). Rows without a branch are legacy: shown.
    .filter((r) => branch === 'all' || !r.data.branchId || r.data.branchId === branch)
    .map(toCustomer)
    .filter((c) => !q || c.name.toLowerCase().includes(q) || (c.code ?? '').toLowerCase().includes(q) || (c.city ?? '').toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * Local-first writes. Order matters: the operation is saved FIRST, then the visible row. A crash between the two
 * leaves an op without a row (the engine copes and the row is rebuilt on confirmation), never a row the user can
 * see whose change was never queued.
 */
async function queue(db: UserDb, op: OutboxOp, row: EntityRow): Promise<void> {
  await db.outbox.add(op)
  await db.entities.put(row)
}

const base = async (db: UserDb, scope: Scope) => ({
  tenantId: scope.tenantId,
  ownerUserId: scope.userId,
  deviceId: await db.deviceId(),
  branchId: scope.branchId ?? null,
})

export async function createCustomer(db: UserDb, scope: Scope, input: CustomerInput): Promise<Customer> {
  const data = customerInput.parse(input)
  const id = uuidv7() // the server accepts client-generated ids (contract §1.4), so this id is final
  const op = newOp({ ...(await base(db, scope)), type: 'customer.create', entity: COLLECTION, clientId: id, payload: data })
  const row: EntityRow = { collection: COLLECTION, id, data: { ...data, ...(scope.branchId ? { branchId: scope.branchId } : {}) }, syncState: 'local', localUpdatedAt: Date.now() }
  await queue(db, op, row)
  return toCustomer(row)
}

export async function updateCustomer(db: UserDb, scope: Scope, id: string, patch: CustomerPatch): Promise<Customer> {
  const parsed = customerPatch.parse(patch)
  const cur = await db.entities.get(COLLECTION, id)
  if (!cur || cur.deleted) throw new CustomerNotFoundError()
  // Send only what actually changed. A full-record update would overwrite fields another device changed meanwhile,
  // and "keep mine" in a conflict relies on the op carrying just the user's own edits.
  const same = (a: unknown, b: unknown) => (a ?? '') === (b ?? '')
  const changes = Object.fromEntries(Object.entries(parsed).filter(([k, v]) => !same(v, cur.data[k]))) as CustomerPatch
  if (Object.keys(changes).length === 0) return toCustomer(cur)
  const op = newOp({
    ...(await base(db, scope)),
    type: 'customer.update',
    entity: COLLECTION,
    clientId: id,
    payload: changes,
    // Concurrency token: the server version this edit was made against. Absent while the create is still unsent.
    ...(cur.serverUpdatedAt ? { expect: { updatedAt: cur.serverUpdatedAt } } : {}),
  })
  const row: EntityRow = { ...cur, data: { ...cur.data, ...changes }, syncState: 'local', localUpdatedAt: Date.now() }
  await queue(db, op, row)
  return toCustomer(row)
}

/** Soft delete (backend ADR). The row stays so the delete can still be edited/discarded until confirmed. */
export async function deleteCustomer(db: UserDb, scope: Scope, id: string): Promise<void> {
  const cur = await db.entities.get(COLLECTION, id)
  if (!cur || cur.deleted) throw new CustomerNotFoundError()
  const op = newOp({
    ...(await base(db, scope)),
    type: 'customer.delete',
    entity: COLLECTION,
    clientId: id,
    payload: {},
    ...(cur.serverUpdatedAt ? { expect: { updatedAt: cur.serverUpdatedAt } } : {}),
  })
  await queue(db, op, { ...cur, deleted: true, syncState: 'local', localUpdatedAt: Date.now() })
}
