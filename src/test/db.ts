import { deleteAllMedicoreDatabases, UserDb } from '@/db'
import type { OutboxOp } from '@/db'

const opened: UserDb[] = []

export async function openTestDb(userId = 'u1', tenantId = 't1', notify?: (c: { pending: number; needsAttention: number }) => void) {
  const db = await UserDb.open(tenantId, userId, { kdfIterations: 1000, onOutboxChange: notify })
  opened.push(db)
  return db
}

/** Close every handle and wipe all Medicore databases so tests never leak state into each other. */
export async function resetDatabases() {
  while (opened.length) opened.pop()!.close()
  await deleteAllMedicoreDatabases()
}

let n = 0
export function makeOp(over: Partial<OutboxOp> = {}): OutboxOp {
  n++
  return {
    opId: `op-${n}-${Math.random().toString(36).slice(2, 8)}`,
    type: 'customer.create',
    entity: 'customers',
    clientId: `c-${n}`,
    ownerUserId: 'u1',
    tenantId: 't1',
    branchId: 'b1',
    deviceId: 'dev1',
    payload: { name: 'Ali Traders', phone: '0300-1234567', secretNote: 'S3CRET-PAYLOAD' },
    dependsOn: [],
    opSchemaVersion: 1,
    createdAt: Date.now() + n,
    status: 'pending',
    attempts: 0,
    ...over,
  }
}

/** Fresh "device": no registry, no databases, store re-initialised (as after a first-ever app start). */
export async function resetDevice() {
  const { authStore } = await import('@/auth/auth-store')
  const { syncStatusStore } = await import('@/stores/sync-status')
  localStorage.clear()
  const { resetPinServer } = await import('./mock-api')
  resetPinServer()
  await resetDatabases()
  syncStatusStore.set({ pending: 0, needsAttention: 0, syncing: false })
  await authStore.init()
}
