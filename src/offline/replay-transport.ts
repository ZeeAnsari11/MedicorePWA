import { ApiError, apiFetch } from '@/api/client'
import type { OutboxOp } from '@/db'
import type { PushOutcome, SyncTransport } from '@/sync/transport'

/** What an offline-queued write stores: the exact request the web app would have made. */
export type QueuedRequest = {
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  path: string
  body?: unknown
  /** Branch header to send (admin's selection when the request was made). */
  branch?: string | null
  /** For creates the server numbers/identifies: field of the response holding the real id (becomes `canonicalId`). */
  idFrom?: string
  /** A DELETE that finds nothing on replay means it already happened. */
  missingIsDone?: boolean
}
export type QueuedPayload = { request: QueuedRequest; label: string; /** What the form needs to reopen the request for editing (never sent). */ meta?: unknown }

const TRANSIENT = new Set([408, 425, 429, 500, 502, 503, 504])

const bodyId = (v: unknown, field: string): string | undefined => {
  const x = v && typeof v === 'object' ? (v as Record<string, unknown>)[field] : undefined
  return typeof x === 'string' ? x : undefined
}

/**
 * Sends a stored request to the existing API. Only an explicit success counts as applied; a refusal from the server is
 * kept with the server's own explanation; anything uncertain is retried (safe: every request carries its op id as `Idempotency-Key`).
 */
export const restReplayTransport: SyncTransport = {
  available: true,
  async push(op: OutboxOp, ctx): Promise<PushOutcome> {
    const { request } = (op.payload ?? {}) as Partial<QueuedPayload>
    if (!request?.path || !request.method) return { kind: 'rejected', code: 'bad_payload', message: 'This queued change has no request to send. Edit or discard it.' }
    try {
      const res = await apiFetch<unknown>(request.path, {
        method: request.method, body: request.body, signal: ctx.signal, branch: request.branch,
        // The op id: the API answers a repeat with the first result instead of applying it again.
        headers: { 'Idempotency-Key': op.opId, 'X-Queued-Offline': '1' }, // tells the server this was booked offline, so a line whose stock ran out meanwhile is kept for review, not the whole order refused
      })
      return { kind: 'applied', result: res, canonicalId: request.idFrom ? bodyId(res, request.idFrom) : undefined, serverUpdatedAt: bodyId(res, 'updatedAt') }
    } catch (e) {
      if (!(e instanceof ApiError)) return { kind: 'retryable', code: 'client_error', message: (e as Error).message }
      if (e.isNetwork) return { kind: 'retryable', code: 'network', message: e.message, network: true }
      if (e.status === 401) return { kind: 'auth' }
      if (e.status === 404 && request.missingIsDone) return { kind: 'duplicate' }
      if (TRANSIENT.has(e.status)) {
        const secs = e.retryAfter ? Number(e.retryAfter) : NaN
        return { kind: 'retryable', code: String(e.status), message: e.message, retryAfterMs: Number.isFinite(secs) ? secs * 1000 : undefined }
      }
      return { kind: 'rejected', code: `http_${e.status}`, message: e.message, result: e.body }
    }
  },
}
