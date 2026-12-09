import type { OutboxOp } from '@/db'

/**
 * What the server said about one op. The contract F5 relies on: the server de-duplicates by `opId`
 * (resending an applied op answers `duplicate` with the same ids), and returns the server id for creates.
 */
export type PushOutcome =
  | { kind: 'applied' | 'duplicate'; canonicalId?: string; result?: unknown; serverUpdatedAt?: string }
  | { kind: 'rejected'; code: string; message: string; result?: unknown }
  | { kind: 'retryable'; code: string; message?: string; retryAfterMs?: number; network?: boolean }
  | { kind: 'auth' }

export type PullItem = { id: string; updatedAt: string; deleted: boolean; data?: Record<string, unknown> }

/** docs/sync-pull-contract.md §2. */
export type PullOutcome =
  | { kind: 'page'; mode: 'snapshot' | 'delta'; items: PullItem[]; cursor: string; hasMore: boolean; snapshotComplete: boolean; settledThrough?: string }
  | { kind: 'cursor_expired' }
  | { kind: 'forbidden' }
  | { kind: 'auth' }
  | { kind: 'retryable'; code: string; message?: string; retryAfterMs?: number; network?: boolean }

export type PullRequest = { collection: string; cursor: string | null; limit: number; signal: AbortSignal }

export interface SyncTransport {
  /** False when no server contract is wired yet; ops then simply wait. */
  readonly available: boolean
  push(op: OutboxOp, ctx: { signal: AbortSignal }): Promise<PushOutcome>
  /** Absent on transports that cannot read from the server; the engine then simply skips pulling. */
  pull?(req: PullRequest): Promise<PullOutcome>
}

/** Default until the backend exposes a sync endpoint: nothing is sent, nothing is lost. */
export const noTransport: SyncTransport = {
  available: false,
  push: () => Promise.reject(new Error('Sync is not configured')),
}
