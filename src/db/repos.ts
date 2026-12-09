import type { Dexie, Table } from 'dexie'
import type { Protector } from '@/security/crypto'
import { ENTITY_SEALED, OUTBOX_SEALED, openFields, sealFields } from './sealed'
import {
  UNCONFIRMED,
  type CursorRow,
  type EntityRow,
  type IdMapRow,
  type MetaRow,
  type OutboxOp,
  type OpMeta,
  type OutboxStatus,
  type SyncLogRow,
} from './types'

export class StorageFullError extends Error {
  constructor() {
    super('Device storage is full. Free up space; nothing was lost.')
    this.name = 'StorageFullError'
  }
}

export function isQuotaError(e: unknown): boolean {
  const name = (e as { name?: string } | null)?.name
  const inner = (e as { inner?: { name?: string } } | null)?.inner?.name
  return name === 'QuotaExceededError' || inner === 'QuotaExceededError'
}

async function guardQuota<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    if (isQuotaError(e)) throw new StorageFullError()
    throw e
  }
}

type Versioned = { rev?: number }

/**
 * Read → transform → write with a version check. WebCrypto is not Dexie-aware, so awaiting it inside a
 * transaction would silently commit the transaction early; instead the crypto work happens outside and the
 * short write transaction only succeeds if nobody changed the row meanwhile (otherwise we retry).
 */
async function casUpdate<R extends Versioned>(
  db: Dexie,
  table: Table<R, unknown>,
  key: unknown,
  produce: (current: R | undefined) => Promise<R | undefined>,
): Promise<R | undefined> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const before = await table.get(key as never)
    const next = await produce(before)
    if (!next) return undefined
    const written = await db.transaction('rw', table, async () => {
      const now = await table.get(key as never)
      if ((now?.rev ?? 0) !== (before?.rev ?? 0)) return false
      await table.put({ ...next, rev: (before?.rev ?? 0) + 1 })
      return true
    })
    if (written) return { ...next, rev: (before?.rev ?? 0) + 1 }
  }
  throw new Error('Could not update record: too much concurrent change')
}

export class MetaRepo {
  constructor(private t: Table<MetaRow, string>) {}
  async get<T>(key: string): Promise<T | undefined> {
    return (await this.t.get(key))?.value as T | undefined
  }
  async set(key: string, value: unknown): Promise<void> {
    await guardQuota(() => this.t.put({ key, value }))
  }
  async delete(key: string): Promise<void> {
    await this.t.delete(key)
  }
}

export class OutboxRepo {
  constructor(
    private db: Dexie,
    private t: Table<OutboxOp, string>,
    private protector: Protector,
    private onChange: () => void,
  ) {}

  private aad = (opId: string) => `outbox|${opId}`
  private seal = (op: OutboxOp) => sealFields(this.protector, this.aad(op.opId), op as unknown as Record<string, unknown>, OUTBOX_SEALED) as Promise<OutboxOp>
  private open = (op: OutboxOp) => openFields(this.protector, this.aad(op.opId), op as unknown as Record<string, unknown>) as unknown as Promise<OutboxOp>

  async add(op: OutboxOp): Promise<void> {
    const sealed = await this.seal(op)
    await guardQuota(() => this.db.transaction('rw', this.t, async () => {
      if (await this.t.get(op.opId)) throw new Error(`Operation ${op.opId} already exists`)
      await this.t.add({ ...sealed, rev: 1 })
    }))
    this.onChange()
  }

  async get(opId: string): Promise<OutboxOp | undefined> {
    const row = await this.t.get(opId)
    return row ? this.open(row) : undefined
  }

  /** Oldest first. Sealed payloads are opened, so this throws LockedError while locked under L2. */
  async list(status?: OutboxStatus | OutboxStatus[]): Promise<OutboxOp[]> {
    const rows = status
      ? await this.t.where('status').anyOf(Array.isArray(status) ? status : [status]).toArray()
      : await this.t.toArray()
    rows.sort((a, b) => a.createdAt - b.createdAt)
    return Promise.all(rows.map((r) => this.open(r)))
  }

  async update(opId: string, patch: Partial<OutboxOp>): Promise<OutboxOp | undefined> {
    const res = await guardQuota(() => casUpdate(this.db, this.t as Table<OutboxOp, unknown>, opId, async (cur) => {
      if (!cur) return undefined
      const plain = await this.open(cur)
      return this.seal({ ...plain, ...patch, opId, rev: cur.rev })
    }))
    this.onChange()
    return res ? this.open(res) : undefined
  }

  /**
   * Like `update`, but only writes when `guard` accepts the row as it is right now. Returns undefined when the
   * row is gone or the guard refused, so a concurrent edit/discard is never overwritten by a stale transition.
   */
  async updateIf(opId: string, guard: (op: OutboxOp) => boolean, patch: Partial<OutboxOp>): Promise<OutboxOp | undefined> {
    const res = await guardQuota(() => casUpdate(this.db, this.t as Table<OutboxOp, unknown>, opId, async (cur) => {
      if (!cur) return undefined
      // The guard and the planner only look at plaintext fields, so a locked L2 database can still be classified.
      if (!guard(cur)) return undefined
      const plain = await this.open(cur)
      return this.seal({ ...plain, ...patch, opId, rev: cur.rev })
    }))
    this.onChange()
    return res ? this.open(res) : undefined
  }

  /** Plaintext scheduling view of every op. Needs no decryption, so it works while L2 is locked. */
  async index(): Promise<OpMeta[]> {
    const out: OpMeta[] = []
    await this.t.each((r) =>
      out.push({
        opId: r.opId,
        type: r.type,
        entity: r.entity,
        clientId: r.clientId,
        tenantId: r.tenantId,
        ownerUserId: r.ownerUserId,
        status: r.status,
        createdAt: r.createdAt,
        dependsOn: r.dependsOn,
        attempts: r.attempts,
        nextAttemptAt: r.nextAttemptAt,
        lastError: r.lastError,
      }),
    )
    return out
  }

  /** Counts need no decryption: status is a plaintext index. */
  async counts(): Promise<Record<OutboxStatus, number>> {
    const out: Record<OutboxStatus, number> = { pending: 0, inflight: 0, applied: 0, rejected: 0, blocked: 0, failed_retryable: 0 }
    await this.t.each((r) => {
      out[r.status]++
    })
    return out
  }

  async unconfirmedCount(): Promise<number> {
    const c = await this.counts()
    return UNCONFIRMED.reduce((n, s) => n + c[s], 0)
  }

  /** Never called by the sync engine itself; only an explicit user discard may delete an op. */
  async remove(opId: string): Promise<void> {
    await this.t.delete(opId)
    this.onChange()
  }
}

export class EntityRepo {
  constructor(private db: Dexie, private t: Table<EntityRow, [string, string]>, private protector: Protector) {}

  private aad = (c: string, id: string) => `entity|${c}|${id}`
  private async seal(row: EntityRow): Promise<EntityRow> {
    const fields = ENTITY_SEALED[row.collection] ?? []
    const data = await sealFields(this.protector, this.aad(row.collection, row.id), row.data, fields)
    const { _sealed, ...rest } = data
    let remote = row.remote
    if (remote) {
      // "Theirs" holds the same sensitive fields as the row itself, so it is sealed the same way.
      const r = await sealFields(this.protector, `${this.aad(row.collection, row.id)}|remote`, remote.data, fields)
      const { _sealed: rs, ...rdata } = r
      remote = { ...remote, data: rdata, ...(rs ? { _sealed: rs } : {}) }
    }
    return { ...row, data: rest, ...(remote ? { remote } : {}), ...(_sealed ? { _sealed } : {}) }
  }
  private async open(row: EntityRow): Promise<EntityRow> {
    const { _sealed, ...base } = row
    const data = await openFields(this.protector, this.aad(row.collection, row.id), { ...row.data, ...(_sealed ? { _sealed } : {}) })
    let remote = base.remote
    if (remote) {
      const { _sealed: rs, ...rest } = remote
      remote = { ...rest, data: await openFields(this.protector, `${this.aad(row.collection, row.id)}|remote`, { ...remote.data, ...(rs ? { _sealed: rs } : {}) }) }
    }
    return { ...base, data, ...(remote ? { remote } : {}) }
  }

  async put(row: EntityRow): Promise<EntityRow> {
    const saved = await guardQuota(() => casUpdate(this.db, this.t as Table<EntityRow, unknown>, [row.collection, row.id], async () => this.seal(row)))
    return this.open(saved as EntityRow)
  }

  /**
   * Read-modify-write against the row as it is NOW. `fn` gets the current row (or undefined) and returns the row to
   * store, or undefined to leave it alone. Use this, not get+put, whenever the user could be editing the same row
   * concurrently (pull, acknowledgements): a stale put would silently erase their edit.
   */
  async mutate(collection: string, id: string, fn: (cur: EntityRow | undefined) => EntityRow | undefined): Promise<EntityRow | undefined> {
    const saved = await guardQuota(() =>
      casUpdate(this.db, this.t as Table<EntityRow, unknown>, [collection, id], async (cur) => {
        const next = fn(cur ? await this.open(cur as EntityRow) : undefined)
        return next ? this.seal(next) : undefined
      }),
    )
    return saved ? this.open(saved as EntityRow) : undefined
  }

  /** Plaintext keys (`collection|id`) of rows in conflict. No decryption, so the sender can consult it while L2 is locked. */
  async conflictKeys(): Promise<Set<string>> {
    const keys = new Set<string>()
    await this.t.each((r) => {
      if (r.syncState === 'conflict' && r.remote) keys.add(`${r.collection}|${r.id}`)
    })
    return keys
  }

  /** Deletes a row only if `pred` still accepts it at the moment of deletion (checked inside the transaction). */
  async deleteIf(collection: string, id: string, pred: (r: EntityRow) => boolean): Promise<boolean> {
    return this.db.transaction('rw', this.t, async () => {
      const r = await this.t.get([collection, id])
      if (!r || !pred(r)) return false
      await this.t.delete([collection, id])
      return true
    })
  }

  /** Rows that hold a server version alongside unsent local changes, waiting for the user to choose. */
  async conflicts(): Promise<EntityRow[]> {
    const rows = await this.t.filter((r) => r.syncState === 'conflict' && !!r.remote).toArray()
    return Promise.all(rows.map((r) => this.open(r)))
  }

  async get(collection: string, id: string): Promise<EntityRow | undefined> {
    const row = await this.t.get([collection, id])
    return row ? this.open(row) : undefined
  }

  async list(collection: string): Promise<EntityRow[]> {
    const rows = await this.t.where('collection').equals(collection).toArray()
    return Promise.all(rows.map((r) => this.open(r)))
  }

  async delete(collection: string, id: string): Promise<void> {
    await this.t.delete([collection, id])
  }
}

export class IdMapRepo {
  constructor(private t: Table<IdMapRow, string>) {}
  put(row: IdMapRow) {
    return guardQuota(() => this.t.put(row))
  }
  get(clientId: string) {
    return this.t.get(clientId)
  }
  list() {
    return this.t.toArray()
  }
}

const SYNC_LOG_MAX = 1000
export class SyncLogRepo {
  constructor(private t: Table<SyncLogRow, number>) {}
  async add(row: Omit<SyncLogRow, 'id' | 'at'> & { at?: number }): Promise<void> {
    await guardQuota(() => this.t.add({ at: Date.now(), ...row }))
    const n = await this.t.count()
    if (n > SYNC_LOG_MAX + 100) {
      const old = await this.t.orderBy('id').limit(n - SYNC_LOG_MAX).primaryKeys()
      await this.t.bulkDelete(old)
    }
  }
  recent(limit = 100) {
    return this.t.orderBy('id').reverse().limit(limit).toArray()
  }
}

export class CursorRepo {
  constructor(private t: Table<CursorRow, string>) {}
  get(collection: string) {
    return this.t.get(collection)
  }
  set(row: CursorRow) {
    return this.t.put(row)
  }
}
