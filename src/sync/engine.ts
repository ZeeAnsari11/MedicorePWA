import { LockedError } from '@/security/crypto'
import type { OpMeta, OutboxOp, UserDb } from '@/db'
import { syncStatusStore, type SyncStatus } from '@/stores/sync-status'
import { aliasPatch } from './alias'
import { keepMine, takeTheirs } from './conflicts'
import { PULL_COLLECTIONS, type PullCollection } from './collections'
import { runPull, type PullResult } from './pull'
import { ATTENTION_ATTEMPTS, backoffDelay, type BackoffOpts } from './backoff'
import { acquireSyncLock, renewLease } from './lock'
import { nextWake, planOps } from './order'
import { OpInFlightError, OpNotEditableError } from './errors'
import { EDITABLE } from './transitions'
import { noTransport, type PushOutcome, type SyncTransport } from './transport'

export { OpInFlightError, OpNotEditableError }

export type PassStatus =
  | 'done' // queue examined; anything left is waiting on a retry time or a dependency
  | 'stopped'
  | 'locked' // another tab/engine is syncing
  | 'offline'
  | 'no_auth'
  | 'no_transport'
  | 'sealed' // L2 is locked, ops cannot be opened
  | 'auth' // server rejected the session mid-pass
  | 'network'
  | 'error'
export type PassResult = {
  status: PassStatus
  applied: number
  rejected: number
  retried: number
  /** What the pull half of the pass did; 'skipped' when the push half stopped early. */
  pull: PullResult['status'] | 'skipped'
  pulled: number
  conflicts: number
}

export type EngineOptions = {
  db: UserDb
  account: { tenantId: string; userId: string }
  transport?: SyncTransport
  now?: () => number
  backoff?: BackoffOpts
  isOnline?: () => boolean
  hasAuth?: () => boolean
  onAuthRequired?: () => void
  setStatus?: (patch: Partial<SyncStatus>) => void
  requestTimeoutMs?: number
  leaseTtlMs?: number
  /** Optimistic local update after the user edits an unsent op; module code supplies the entity mapping. */
  applyEdit?: (op: OutboxOp) => Promise<void>
  /** Branch id or 'all'; selects the cursor/scope for pulls (docs/sync-pull-contract.md §8). */
  scope?: () => string
  pullCollections?: PullCollection[]
  pullLimit?: number
}

const IDLE_TICK_MS = 5 * 60_000

export class SyncEngine {
  private readonly db: UserDb
  private readonly transport: SyncTransport
  private readonly now: () => number
  private readonly owner = `eng-${Math.random().toString(36).slice(2)}`
  private running: Promise<PassResult> | null = null
  private started = false
  /** Set by stop(); an in-progress pass ends after its current op. Manual syncNow() works without start(). */
  private stopped = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private readonly onOnline = () => void this.syncNow()
  private readonly setStatus: (patch: Partial<SyncStatus>) => void
  private pullFailures = 0
  private pullBackoffUntil = 0
  private readonly denied = new Set<string>()
  private readonly derivedState = { lastAt: -Infinity, minIntervalMs: 30_000 }

  constructor(private readonly o: EngineOptions) {
    this.db = o.db
    this.transport = o.transport ?? noTransport
    this.now = o.now ?? Date.now
    this.setStatus = o.setStatus ?? ((p) => syncStatusStore.set(p))
  }

  // ---- lifecycle -----------------------------------------------------------------------------

  start(): void {
    if (this.started) return
    this.started = true
    this.stopped = false
    globalThis.addEventListener?.('online', this.onOnline)
    void this.syncNow()
  }

  stop(): void {
    this.started = false
    this.stopped = true
    globalThis.removeEventListener?.('online', this.onOnline)
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  /** Runs a pass. Concurrent callers join the pass already in progress instead of starting another. */
  syncNow(): Promise<PassResult> {
    if (this.running) return this.running
    const p = this.guarded().finally(() => {
      if (this.running === p) this.running = null
    })
    this.running = p
    return p
  }

  private empty(status: PassStatus): PassResult {
    return { status, applied: 0, rejected: 0, retried: 0, pull: 'skipped', pulled: 0, conflicts: 0 }
  }

  private async guarded(): Promise<PassResult> {
    const online = this.o.isOnline ?? (() => globalThis.navigator?.onLine !== false)
    if (!this.transport.available) return this.empty('no_transport')
    if (!online()) return this.empty('offline')
    if (this.o.hasAuth && !this.o.hasAuth()) return this.empty('no_auth')
    const ttl = this.o.leaseTtlMs ?? 60_000
    const release = await acquireSyncLock(this.db, this.owner, this.now, ttl)
    if (!release) return this.empty('locked')
    this.setStatus({ syncing: true })
    let result = this.empty('error')
    try {
      result = await this.pass()
      if (result.status === 'done') result = await this.pullPhase(result)
    } catch (e) {
      await this.log('error', `Sync pass failed: ${(e as Error).message}`)
    } finally {
      await release().catch(() => {})
      this.setStatus({
        syncing: false,
        ...(result.status === 'done' && (result.pull === 'ok' || result.pull === 'unsupported') ? { lastSyncedAt: this.now() } : {}),
      })
    }
    await this.scheduleWake()
    return result
  }

  // ---- pull ------------------------------------------------------------------------------------

  private async pullPhase(res: PassResult): Promise<PassResult> {
    if (this.now() < this.pullBackoffUntil) return { ...res, pull: 'skipped' }
    const r = await this.safePull()
    return this.afterPull(res, r)
  }

  private async safePull(): Promise<PullResult> {
    try {
      return await this.runPullOnce()
    } catch (e) {
      // A local failure while applying (storage, crash) must not cost the push result; the cursor did not move.
      await this.log('error', `Refresh from the server failed: ${(e as Error).message}`)
      return { status: 'error', pulled: 0, conflicts: 0, forbidden: [...this.denied] }
    }
  }

  private runPullOnce(): Promise<PullResult> {
    return runPull({
      db: this.db,
      transport: this.transport,
      scope: this.o.scope?.() ?? 'all',
      collections: this.o.pullCollections ?? PULL_COLLECTIONS,
      limit: this.o.pullLimit ?? 200,
      now: this.now,
      timeoutMs: this.o.requestTimeoutMs ?? 30_000,
      indexMine: () => this.indexMine(),
      isStopped: () => this.stopped,
      denied: this.denied,
      derivedState: this.derivedState,
      log: (kind, message, detail) => this.db.syncLog.add({ kind, message, detail }).catch(() => {}),
    })
  }

  private async afterPull(res: PassResult, r: PullResult): Promise<PassResult> {
    if (r.status === 'ok' || r.status === 'unsupported') {
      this.pullFailures = 0
      this.pullBackoffUntil = 0
    } else if (r.status === 'retry' || r.status === 'network' || r.status === 'error') {
      this.pullFailures++
      this.pullBackoffUntil = this.now() + (r.retryAfterMs ?? backoffDelay(this.pullFailures, this.o.backoff))
      await this.log('error', `Could not refresh from the server; will try again in ${Math.round((this.pullBackoffUntil - this.now()) / 1000)}s.`)
    } else if (r.status === 'auth') {
      this.o.onAuthRequired?.()
    }
    if (r.pulled || r.conflicts) await this.db.emitCounts().catch(() => {})
    return { ...res, pull: r.status, pulled: r.pulled, conflicts: r.conflicts }
  }

  private conflictCtx() {
    return {
      db: this.db,
      now: this.now,
      indexMine: () => this.indexMine(),
      log: (kind: 'info', message: string, opId?: string, detail?: unknown) => this.log(kind, message, opId, detail),
    }
  }

  /** Resolve a conflict by sending the user's version (re-based on the server's). */
  async keepMine(entity: string, id: string): Promise<void> {
    await keepMine(this.conflictCtx(), entity, id)
    await this.db.emitCounts().catch(() => {})
    void this.syncNow()
  }

  /** Resolve a conflict by adopting the server's version and discarding the unsent changes (needs confirmation). */
  async takeTheirs(entity: string, id: string, opts: { confirmed: boolean }): Promise<void> {
    await takeTheirs(this.conflictCtx(), entity, id, opts)
    await this.db.emitCounts().catch(() => {})
    void this.syncNow()
  }

  // ---- the pass --------------------------------------------------------------------------------

  private mine = (o: OpMeta) => o.tenantId === this.o.account.tenantId && o.ownerUserId === this.o.account.userId

  private async indexMine(): Promise<OpMeta[]> {
    const all = await this.db.outbox.index()
    const foreign = all.filter((o) => !this.mine(o))
    if (foreign.length) await this.log('error', `Ignored ${foreign.length} operation(s) that belong to another account; left untouched.`)
    return all.filter(this.mine)
  }

  private async pass(): Promise<PassResult> {
    const res = this.empty('done')
    // We hold the lock, so nothing else can be sending: any `inflight` row is a leftover from an interrupted
    // run. Same opId + server de-duplication makes resending it safe; it is never assumed to have succeeded.
    for (const o of await this.indexMine()) {
      if (o.status === 'inflight') {
        await this.db.outbox.updateIf(o.opId, (r) => r.status === 'inflight', { status: 'pending' })
        await this.log('info', `Recovered interrupted operation ${o.type}`, o.opId)
      }
    }
    for (let guard = 0; guard < 100_000; guard++) {
      if (this.stopped) return { ...res, status: 'stopped' }
      const idx = await this.indexMine()
      const plan = planOps(idx, this.now(), await this.db.entities.conflictKeys())
      if (plan.toBlock.length || plan.toUnblock.length) {
        for (const b of plan.toBlock) {
          await this.db.outbox.updateIf(b.opId, (r) => r.status === 'pending' || r.status === 'failed_retryable', {
            status: 'blocked',
            lastError: { code: b.reason, message: 'Waiting for an earlier change that needs your attention.', at: this.now() },
          })
        }
        for (const id of plan.toUnblock) {
          await this.db.outbox.updateIf(id, (r) => r.status === 'blocked', { status: 'pending', lastError: undefined })
        }
        continue
      }
      const next = plan.runnable[0]
      if (!next) return res
      const outcome = await this.sendOne(next, res)
      if (outcome) return { ...res, status: outcome }
      await renewLease(this.db, this.owner, this.now, this.o.leaseTtlMs ?? 60_000)
    }
    return { ...res, status: 'error' }
  }

  /** Sends one op. Returns a status when the pass must stop, undefined to carry on. */
  private async sendOne(meta: OpMeta, res: PassResult): Promise<PassStatus | undefined> {
    let op: OutboxOp | undefined
    try {
      op = await this.db.outbox.get(meta.opId)
    } catch (e) {
      if (e instanceof LockedError) return 'sealed'
      throw e
    }
    if (!op) return undefined
    const sending = await this.db.outbox.updateIf(meta.opId, (r) => r.status === 'pending' || r.status === 'failed_retryable', { status: 'inflight' })
    if (!sending) return undefined // edited/discarded meanwhile

    let outcome: PushOutcome
    try {
      outcome = await this.push(sending)
    } catch (e) {
      outcome = { kind: 'retryable', code: 'network', message: (e as Error).message, network: true }
    }

    const online = this.o.isOnline ?? (() => globalThis.navigator?.onLine !== false)
    const inflight = (r: OutboxOp) => r.status === 'inflight'
    switch (outcome.kind) {
      case 'applied':
      case 'duplicate': {
        try {
          // Local bookkeeping first, `applied` last: a crash in between leaves the op inflight, it is resent,
          // the server answers `duplicate`, and these steps are idempotent.
          await this.ack(sending, outcome)
          await this.db.outbox.updateIf(meta.opId, inflight, {
            status: 'applied',
            result: outcome.result,
            lastError: undefined,
            nextAttemptAt: undefined,
          })
        } catch (e) {
          await this.db.outbox.updateIf(meta.opId, inflight, { status: 'pending' }).catch(() => {})
          await this.log('error', `Could not record server confirmation: ${(e as Error).message}`, meta.opId)
          return 'error'
        }
        res.applied++
        await this.log('ack', `Confirmed ${sending.type}${outcome.kind === 'duplicate' ? ' (already on server)' : ''}`, meta.opId)
        return undefined
      }
      case 'rejected':
        await this.db.outbox.updateIf(meta.opId, inflight, {
          status: 'rejected',
          lastError: { code: outcome.code, message: outcome.message, at: this.now() },
        })
        res.rejected++
        if (outcome.code === 'conflict') {
          await this.adoptConflictResult(sending, outcome.result)
          await this.db.emitCounts().catch(() => {})
        }
        await this.log('reject', `Server rejected ${sending.type}: ${outcome.message}`, meta.opId, { code: outcome.code })
        return undefined
      case 'auth':
        await this.db.outbox.updateIf(meta.opId, inflight, { status: 'pending' })
        this.o.onAuthRequired?.()
        return 'auth'
      case 'retryable': {
        if (outcome.network && !online()) {
          await this.db.outbox.updateIf(meta.opId, inflight, { status: 'pending' }) // offline is not the op's fault
          return 'offline'
        }
        const attempts = sending.attempts + 1
        const delay = outcome.retryAfterMs ?? backoffDelay(attempts, this.o.backoff)
        await this.db.outbox.updateIf(meta.opId, inflight, {
          status: 'failed_retryable',
          attempts,
          nextAttemptAt: this.now() + delay,
          lastError: { code: outcome.code, message: outcome.message ?? 'Temporary problem, will retry.', at: this.now() },
        })
        res.retried++
        await this.log('error', `Will retry ${sending.type} in ${Math.round(delay / 1000)}s (attempt ${attempts})`, meta.opId, { code: outcome.code })
        return outcome.network ? 'network' : undefined
      }
    }
  }

  /** The server refused an edit as stale and sent its current version (push contract §5): keep it as "theirs". */
  private async adoptConflictResult(op: OutboxOp, result: unknown): Promise<void> {
    const r = result && typeof result === 'object' ? (result as Record<string, unknown>) : null
    if (!r || typeof r.updatedAt !== 'string') return
    const updatedAt = r.updatedAt
    const deleted = !!r.deletedAt
    await this.db.entities.mutate(op.entity, op.clientId, (cur) => {
      if (!cur || (cur.remote && cur.remote.updatedAt >= updatedAt) || cur.serverUpdatedAt === updatedAt) return undefined
      return { ...cur, syncState: 'conflict', remote: { data: deleted ? {} : r, updatedAt, deleted } }
    })
  }

  /** Races the transport against a timeout. A timeout is "unknown": the op is resent and the server de-duplicates. */
  private push(op: OutboxOp): Promise<PushOutcome> {
    const ctrl = new AbortController()
    const ms = this.o.requestTimeoutMs ?? 30_000
    let t: ReturnType<typeof setTimeout>
    const timeout = new Promise<PushOutcome>((resolve) => {
      t = setTimeout(() => {
        ctrl.abort()
        resolve({ kind: 'retryable', code: 'timeout', message: 'The server did not answer in time.', network: true })
      }, ms)
    })
    return Promise.race([this.transport.push(op, { signal: ctrl.signal }), timeout]).finally(() => clearTimeout(t))
  }

  /** Local effects of a server confirmation: id mapping, entity re-key, and pointing unsent ops at the new id. */
  private async ack(op: OutboxOp, outcome: Extract<PushOutcome, { kind: 'applied' | 'duplicate' }>): Promise<void> {
    const { canonicalId } = outcome
    const remaining = (await this.indexMine()).some(
      (o) => o.opId !== op.opId && o.entity === op.entity && o.clientId === op.clientId && o.status !== 'applied' && o.status !== 'rejected',
    )
    const aliased = canonicalId && canonicalId !== op.clientId ? canonicalId : null
    if (aliased) {
      await this.db.idmap.put({ clientId: op.clientId, canonicalId: aliased, entity: op.entity, at: this.now(), reason: 'server-assigned' })
      for (const meta of await this.indexMine()) {
        if (meta.opId === op.opId || meta.status === 'applied' || meta.status === 'inflight') continue
        const other = await this.db.outbox.get(meta.opId)
        const patch = other && aliasPatch(other, op.clientId, aliased)
        if (patch) await this.db.outbox.updateIf(meta.opId, (r) => r.status !== 'applied' && r.status !== 'inflight', patch)
      }
    }
    // Later edits to the same record were made against the older server version. This op was the cause of the
    // change, so move their concurrency token forward; otherwise a user's own queued edits would "conflict".
    if (outcome.serverUpdatedAt) {
      for (const meta of await this.indexMine()) {
        const mineLater = meta.opId !== op.opId && meta.entity === op.entity && (meta.clientId === op.clientId || meta.clientId === aliased)
        if (!mineLater || meta.createdAt < op.createdAt || (meta.status !== 'pending' && meta.status !== 'failed_retryable' && meta.status !== 'blocked')) continue
        const other = await this.db.outbox.get(meta.opId)
        const exp = other?.expect as { updatedAt?: string } | undefined
        if (exp?.updatedAt && exp.updatedAt !== outcome.serverUpdatedAt) {
          await this.db.outbox.updateIf(meta.opId, (r) => r.status !== 'applied' && r.status !== 'inflight', {
            expect: { ...exp, updatedAt: outcome.serverUpdatedAt },
          })
        }
      }
    }
    const id = aliased ?? op.clientId
    // Server state replaces local fields only when nothing newer is waiting to be sent; otherwise the user's unsent
    // edits stay on top and just the concurrency token advances. mutate() re-reads the row, so an edit made while this
    // request was in flight is never overwritten.
    const server = !remaining && outcome.result && typeof outcome.result === 'object' ? (outcome.result as Record<string, unknown>) : null
    const moved = await this.db.entities.mutate(op.entity, op.clientId, (row) => {
      if (!row) return undefined
      const { remote: keepRemote, ...rest } = row
      return {
        ...rest,
        id,
        data: server ? { ...row.data, ...server } : row.data,
        syncState: remaining ? (row.syncState === 'conflict' ? 'conflict' : 'local') : 'server',
        // Queued edits were made on top of this confirmed version, so the token moves forward either way (see above).
        serverUpdatedAt: outcome.serverUpdatedAt ?? row.serverUpdatedAt,
        ...(remaining && keepRemote ? { remote: keepRemote } : {}),
        ...(server ? { deleted: !!server.deletedAt } : {}),
      }
    })
    if (moved && aliased) await this.db.entities.delete(op.entity, op.clientId)
  }

  private async scheduleWake(): Promise<void> {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (!this.started) return
    const due = nextWake((await this.indexMine()).filter((o) => o.status === 'failed_retryable'))
    const pullDue = this.pullBackoffUntil > this.now() ? this.pullBackoffUntil : null
    const next = [due, pullDue].filter((t): t is number => t !== null)
    const ms = next.length ? Math.max(1_000, Math.min(...next) - this.now()) : IDLE_TICK_MS
    this.timer = setTimeout(() => void this.syncNow(), Math.min(ms, IDLE_TICK_MS))
  }

  // ---- user actions on unsent ops ------------------------------------------------------------

  /** Changes what will be sent. Only possible before the server has accepted the op. */
  async editOp(opId: string, patch: Partial<Pick<OutboxOp, 'payload' | 'expect' | 'preconditions'>>): Promise<OutboxOp> {
    const cur = await this.db.outbox.get(opId)
    if (!cur) throw new Error('That change no longer exists.')
    if (cur.status === 'inflight') throw new OpInFlightError()
    if (!EDITABLE.includes(cur.status)) throw new OpNotEditableError(cur.status)
    const updated = await this.db.outbox.updateIf(opId, (r) => EDITABLE.includes(r.status), {
      ...patch,
      status: cur.status === 'blocked' ? 'blocked' : 'pending',
      attempts: 0,
      nextAttemptAt: undefined,
      lastError: undefined,
    })
    if (!updated) {
      const now = await this.db.outbox.get(opId)
      throw now?.status === 'inflight' ? new OpInFlightError() : new OpNotEditableError(now?.status ?? 'missing')
    }
    await this.log('info', `Edited ${updated.type} before sending (was ${cur.status})`, opId)
    await this.o.applyEdit?.(updated)
    return updated
  }

  /** Send again as-is (clears the error and the backoff). */
  async retryOp(opId: string): Promise<void> {
    const ok = await this.db.outbox.updateIf(opId, (r) => r.status === 'rejected' || r.status === 'failed_retryable', {
      status: 'pending',
      attempts: 0,
      nextAttemptAt: undefined,
      lastError: undefined,
    })
    if (!ok) throw new OpNotEditableError('this')
    await this.log('info', 'Retry requested', opId)
  }

  /**
   * The only way an op is ever deleted. The caller must pass `{ confirmed: true }` after showing the user that the
   * change will be lost. Only metadata is logged (payloads may be sealed). Dependent ops become blocked, not deleted.
   */
  async discardOp(opId: string, opts: { confirmed: boolean }): Promise<void> {
    if (opts?.confirmed !== true) throw new Error('Discarding a change needs explicit confirmation.')
    const cur = (await this.db.outbox.index()).find((o) => o.opId === opId)
    if (!cur || !this.mine(cur)) throw new Error('That change no longer exists.')
    if (cur.status === 'inflight') throw new OpInFlightError()
    if (cur.status === 'applied') throw new OpNotEditableError('confirmed')
    await this.log('info', `Discarded by user: ${cur.type} (${cur.status}, ${cur.attempts} attempts)`, opId, {
      entity: cur.entity,
      clientId: cur.clientId,
      lastError: cur.lastError,
    })
    await this.db.outbox.remove(opId)
    await this.settleDiscarded(cur)
  }

  /**
   * After a discard the local row must not keep claiming a change that will never be sent. A discarded create
   * removes the never-synced row; any other discard un-hides a pending delete and flags the row as differing
   * from the server ('conflict') until a pull can refresh it. Skipped while other ops on the record are queued.
   */
  private async settleDiscarded(cur: OpMeta): Promise<void> {
    const others = (await this.indexMine()).some((o) => o.entity === cur.entity && o.clientId === cur.clientId && o.status !== 'applied')
    if (others) return
    const row = await this.db.entities.get(cur.entity, cur.clientId)
    if (row?.syncState === 'conflict' && row.remote) {
      // Nothing of the user's is left on a record that disagreed with the server: adopt the server's version.
      const remote = row.remote
      await this.db.entities.mutate(cur.entity, cur.clientId, (r) => {
        if (!r?.remote) return undefined
        const { remote: _drop, ...rest } = r
        void _drop
        return { ...rest, data: remote.deleted ? r.data : { ...remote.data, ...(r.data.outstandingBalance !== undefined ? { outstandingBalance: r.data.outstandingBalance } : {}) }, deleted: remote.deleted, syncState: 'server', serverUpdatedAt: remote.updatedAt }
      })
      return
    }
    if (!row || row.syncState !== 'local') return
    if (cur.type.endsWith('.create')) await this.db.entities.delete(cur.entity, cur.clientId)
    else await this.db.entities.put({ ...row, syncState: 'conflict', ...(cur.type.endsWith('.delete') ? { deleted: false } : {}) })
  }

  attentionCount(ops: OpMeta[]): number {
    return ops.filter((o) => o.status === 'rejected' || o.status === 'blocked' || (o.status === 'failed_retryable' && o.attempts >= ATTENTION_ATTEMPTS)).length
  }

  private log(kind: 'info' | 'ack' | 'reject' | 'error', message: string, opId?: string, detail?: unknown) {
    return this.db.syncLog.add({ kind, message, opId, detail }).catch(() => {})
  }
}
