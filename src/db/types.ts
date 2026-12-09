import type { Envelope } from '@/security/crypto'

/** Bump when the shape of persisted outbox payloads changes; migrations upgrade old ops. */
export const OP_SCHEMA_VERSION = 1

export type OutboxStatus = 'pending' | 'inflight' | 'applied' | 'rejected' | 'blocked' | 'failed_retryable'
/** Statuses that still await a server acknowledgement (shown as "not confirmed"). */
export const UNCONFIRMED: OutboxStatus[] = ['pending', 'inflight', 'blocked', 'failed_retryable']

export type OutboxOp = {
  opId: string
  type: string
  entity: string
  clientId: string
  ownerUserId: string
  tenantId: string
  branchId?: string | null
  deviceId: string
  payload: unknown
  expect?: unknown
  preconditions?: unknown
  dependsOn: string[]
  supersedes?: string
  opSchemaVersion: number
  createdAt: number
  status: OutboxStatus
  attempts: number
  nextAttemptAt?: number
  lastError?: { code: string; message: string; at: number }
  result?: unknown
  /** Compare-and-set counter; managed by the repository. */
  rev?: number
  _sealed?: Envelope
}

export type EntitySyncState = 'server' | 'local' | 'conflict'
export type EntityRow = {
  collection: string
  id: string
  data: Record<string, unknown>
  syncState: EntitySyncState
  serverUpdatedAt?: string
  localUpdatedAt: number
  deleted?: boolean
  /**
   * The newer server version found while this row still had unsent changes ("theirs"). Present only while
   * syncState is 'conflict'; the user's local data and queued ops are untouched until they choose.
   */
  remote?: RemoteVersion
  rev?: number
  _sealed?: Envelope
}
export type RemoteVersion = { data: Record<string, unknown>; updatedAt: string; deleted: boolean; _sealed?: Envelope }

export type MetaRow = { key: string; value: unknown }
export type IdMapRow = { clientId: string; canonicalId: string; entity: string; at: number; reason: string }
export type SyncLogKind = 'info' | 'push' | 'pull' | 'ack' | 'reject' | 'conflict' | 'error'
export type SyncLogRow = { id?: number; at: number; kind: SyncLogKind; opId?: string; message: string; detail?: unknown }
/** `collection` is the cursor key (`<collection>|<scope>`). `snapshot` = a full re-read is still in progress. */
export type CursorRow = { collection: string; cursor: string | null; syncedAt: number; snapshot?: boolean }

/** Plaintext subset of an op: enough to schedule it without opening sealed fields. */
export type OpMeta = Pick<
  OutboxOp,
  'opId' | 'type' | 'entity' | 'clientId' | 'tenantId' | 'ownerUserId' | 'status' | 'createdAt' | 'dependsOn' | 'attempts' | 'nextAttemptAt' | 'lastError'
>

/** Last good response of a GET endpoint (`key` = branch scope + path + sorted query). */
export type HttpCacheRow = { key: string; body: unknown; cachedAt: number }
