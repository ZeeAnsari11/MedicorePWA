import { authStore } from '@/auth/auth-store'
import { ApiError, apiFetch } from '@/api/client'
import type { OutboxOp, UserDb } from '@/db'
import { newOp, uuidv7 } from '@/sync/ids'
import { toast } from '@/stores/toast'
import { successMessage } from './success-messages'
import type { QueuedPayload, QueuedRequest } from './replay-transport'

export type WriteSpec = {
  /** Shown in the Sync Center, e.g. "Add customer Ali Traders". */
  label: string
  /** Outbox op type, e.g. 'customers.create'. */
  type: string
  /** Module/collection the op belongs to (ops on one entity run in order). */
  entity: string
  request: QueuedRequest
  /**
   * Every write carries an `Idempotency-Key` (the op id), and the API does a keyed write at most once, so any write can
   * be queued offline and replayed (default). Set false only for an action that must never run later than now.
   */
  replaySafe?: boolean
  /** Local id of the thing being created (the `clientOpId`), used to show it as pending and to map its server id. */
  clientId?: string
  dependsOn?: string[]
  /** Extra detail kept with a queued request so it can be edited later; never sent to the server. */
  meta?: unknown
}

export type WriteResult<T> = { status: 'done'; data: T } | { status: 'queued'; opId: string; clientId: string }

export class OfflineWriteError extends Error {
  constructor(message = 'This action needs a connection. Nothing was saved.') {
    super(message)
    this.name = 'OfflineWriteError'
  }
}

export const isOnlineNow = () => globalThis.navigator?.onLine !== false

/** Adds the account/branch scope to a request about to be stored. */
export function scopeFor(db: UserDb | null): { tenantId: string; userId: string } {
  const rec = authStore.get().record
  if (!db || !rec) throw new Error('Sign in first.')
  return { tenantId: rec.tenantId, userId: rec.userId }
}

/**
 * Performs a write exactly as the web app would (same endpoint, same body). Online: sent now. Offline, or when the
 * connection drops mid-request, and the request is replay-safe: saved to the outbox and sent automatically later.
 */
export async function performWrite<T>(spec: WriteSpec, opts: { db?: UserDb | null; onQueued?: () => void } = {}): Promise<WriteResult<T>> {
  const db = opts.db ?? authStore.db()
  const replaySafe = spec.replaySafe !== false
  // One id for the attempt now and any replay later: the server recognises a repeat by it and does not apply it twice.
  const opId = uuidv7()
  const queue = async (): Promise<WriteResult<T>> => {
    if (!replaySafe) throw new OfflineWriteError()
    const { tenantId, userId } = scopeFor(db)
    const clientId = spec.clientId ?? uuidv7()
    const payload: QueuedPayload = { request: spec.request, label: spec.label, ...(spec.meta === undefined ? {} : { meta: spec.meta }) }
    const op: OutboxOp = newOp({
      opId, type: spec.type, entity: spec.entity, clientId, payload, tenantId, ownerUserId: userId, deviceId: await db!.deviceId(),
      branchId: spec.request.branch ?? null, dependsOn: spec.dependsOn,
    })
    await db!.outbox.add(op)
    opts.onQueued?.()
    return { status: 'queued', opId: op.opId, clientId }
  }

  if (!isOnlineNow()) return queue()
  try {
    const data = await apiFetch<T>(spec.request.path, {
      method: spec.request.method, body: spec.request.body, branch: spec.request.branch, headers: { 'Idempotency-Key': opId },
    })
    const text = successMessage(spec, data as Record<string, unknown> | undefined)
    if (text) toast.success(text)
    return { status: 'done', data }
  } catch (e) {
    // Unknown outcome (the server may or may not have applied it). Replay-safe writes are queued and de-duplicated.
    if (e instanceof ApiError && e.isNetwork) {
      if (replaySafe) return queue()
      throw new OfflineWriteError('The connection dropped before the server answered. Check the list before trying again.')
    }
    throw e
  }
}
