import { ApiError, apiFetch } from '@/api/client'
import type { OutboxOp } from '@/db'
import type { PullItem, PullOutcome, PullRequest, PushOutcome, SyncTransport } from './transport'

/** docs/sync-push-contract.md §3. */
export const SYNC_CONTRACT_VERSION = '1'
export const SYNC_PATH = '/sync/ops'

const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504])
const REJECTED_STATUS = new Set([400, 403, 404, 409, 413, 422])

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)
const str = (v: unknown) => (typeof v === 'string' ? v : undefined)

/** The wire body for an op. Scope (tenant/user) is deliberately omitted: the server takes it from the token. */
export function toWire(op: OutboxOp) {
  return {
    opId: op.opId,
    type: op.type,
    entity: op.entity,
    clientId: op.clientId,
    payload: op.payload,
    expect: op.expect,
    preconditions: op.preconditions,
    dependsOn: op.dependsOn,
    opSchemaVersion: op.opSchemaVersion,
    createdAt: op.createdAt,
    deviceId: op.deviceId,
    branchId: op.branchId ?? undefined,
  }
}

function retryAfterOf(body: Record<string, unknown> | null, header?: string | null): number | undefined {
  if (typeof body?.retryAfterMs === 'number' && body.retryAfterMs >= 0) return body.retryAfterMs
  const secs = header ? Number(header) : NaN
  return Number.isFinite(secs) && secs >= 0 ? secs * 1000 : undefined
}

/**
 * Maps a server answer to an outcome. Only an explicit, well-formed verdict is final; anything else is
 * retryable so an op is never marked applied or rejected on a guess.
 */
export function interpret(httpStatus: number, body: unknown): PushOutcome {
  const b = obj(body)
  const verdict = str(b?.status)
  if (httpStatus === 401) return { kind: 'auth' }
  if (httpStatus >= 200 && httpStatus < 300) {
    if (verdict === 'applied' || verdict === 'duplicate') {
      return {
        kind: verdict,
        canonicalId: str(b?.canonicalId),
        result: b?.result,
        serverUpdatedAt: str(b?.serverUpdatedAt),
      }
    }
    return { kind: 'retryable', code: 'bad_response', message: 'The server reply was not understood.' }
  }
  if (verdict === 'rejected' && REJECTED_STATUS.has(httpStatus)) {
    return { kind: 'rejected', code: str(b?.code) ?? 'rejected', message: str(b?.message) ?? 'The server refused this change.', result: b?.result }
  }
  if (verdict === 'retryable' || RETRYABLE_STATUS.has(httpStatus)) {
    return { kind: 'retryable', code: str(b?.code) ?? String(httpStatus), message: str(b?.message), retryAfterMs: retryAfterOf(b) }
  }
  // A bare 4xx (e.g. a route that does not exist yet, a proxy error page) is not a verdict about this op.
  return { kind: 'retryable', code: String(httpStatus), message: str(b?.message) ?? `Unexpected server answer (${httpStatus}).` }
}

function parseItem(v: unknown): PullItem | null {
  const o = obj(v)
  if (!o || typeof o.id !== 'string' || typeof o.updatedAt !== 'string') return null
  const deleted = o.deleted === true
  const data = obj(o.data)
  if (!deleted && !data) return null // a live version without data is unusable; the whole page is then retried
  return { id: o.id, updatedAt: o.updatedAt, deleted, ...(data && !deleted ? { data } : {}) }
}

/** docs/sync-pull-contract.md §2. A page is accepted only if every item and the cursor are well formed. */
export function interpretPull(httpStatus: number, body: unknown): PullOutcome {
  const b = obj(body)
  const code = str(b?.code)
  if (httpStatus === 401) return { kind: 'auth' }
  if (httpStatus === 403 && b?.status === 'rejected') return { kind: 'forbidden' }
  if ((httpStatus === 410 || httpStatus === 400) && b?.status === 'rejected' && (code === 'cursor_expired' || code === 'bad_cursor')) {
    return { kind: 'cursor_expired' }
  }
  if (httpStatus >= 200 && httpStatus < 300) {
    const rawItems = Array.isArray(b?.items) ? (b!.items as unknown[]) : null
    const items = rawItems?.map(parseItem)
    const mode = b?.mode
    if (b?.status === 'ok' && items && !items.includes(null) && (mode === 'snapshot' || mode === 'delta') && typeof b.cursor === 'string' && typeof b.hasMore === 'boolean') {
      return { kind: 'page', mode, items: items as PullItem[], cursor: b.cursor, hasMore: b.hasMore, snapshotComplete: b.snapshotComplete === true, settledThrough: str(b.settledThrough) }
    }
    return { kind: 'retryable', code: 'bad_response', message: 'The server reply was not understood.' }
  }
  return { kind: 'retryable', code: code ?? String(httpStatus), message: str(b?.message), retryAfterMs: retryAfterOf(b) }
}

export class HttpTransport implements SyncTransport {
  readonly available = true

  async push(op: OutboxOp, ctx: { signal: AbortSignal }): Promise<PushOutcome> {
    try {
      const body = await apiFetch<unknown>(SYNC_PATH, {
        method: 'POST',
        body: toWire(op),
        signal: ctx.signal,
        headers: { 'Idempotency-Key': op.opId, 'X-Sync-Contract': SYNC_CONTRACT_VERSION },
      })
      return interpret(200, body)
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.isNetwork) return { kind: 'retryable', code: 'network', message: e.message, network: true }
        const out = interpret(e.status, e.body)
        if (out.kind === 'retryable' && out.retryAfterMs === undefined) out.retryAfterMs = retryAfterOf(null, e.retryAfter)
        return out
      }
      if (e instanceof DOMException && e.name === 'AbortError') return { kind: 'retryable', code: 'timeout', network: true }
      return { kind: 'retryable', code: 'client_error', message: (e as Error).message }
    }
  }

  async pull(req: PullRequest): Promise<PullOutcome> {
    const q = new URLSearchParams({ limit: String(req.limit) })
    if (req.cursor) q.set('cursor', req.cursor)
    try {
      const body = await apiFetch<unknown>(`/sync/pull/${encodeURIComponent(req.collection)}?${q}`, {
        signal: req.signal,
        headers: { 'X-Sync-Contract': SYNC_CONTRACT_VERSION },
      })
      return interpretPull(200, body)
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.isNetwork) return { kind: 'retryable', code: 'network', message: e.message, network: true }
        const out = interpretPull(e.status, e.body)
        if (out.kind === 'retryable' && out.retryAfterMs === undefined) out.retryAfterMs = retryAfterOf(null, e.retryAfter)
        return out
      }
      if (e instanceof DOMException && e.name === 'AbortError') return { kind: 'retryable', code: 'timeout', network: true }
      return { kind: 'retryable', code: 'client_error', message: (e as Error).message }
    }
  }
}
