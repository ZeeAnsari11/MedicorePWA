import type { EntityRow } from '@/db'
import { DERIVED_FIELDS } from './collections'
import type { PullItem } from './transport'

export type LocalOps = { hasOps: boolean; hasCreate: boolean }
export type MergeEffect = 'inserted' | 'updated' | 'ignored' | 'conflict'

/** ISO timestamps from the server; falls back to string order if one does not parse. */
export function compareVersions(a: string, b: string): number {
  const x = Date.parse(a)
  const y = Date.parse(b)
  return Number.isNaN(x) || Number.isNaN(y) ? (a < b ? -1 : a > b ? 1 : 0) : x - y
}

const keepDerived = (cur: Record<string, unknown> | undefined) => {
  const out: Record<string, unknown> = {}
  for (const f of DERIVED_FIELDS) if (cur && f in cur) out[f] = cur[f]
  return out
}

/**
 * docs/sync-pull-contract.md §6. Pure: decides what one incoming server version does to one local row.
 * Rows with unsent changes are NEVER overwritten; a differing newer version is stored beside them instead.
 */
export function mergeVersion(
  collection: string,
  cur: EntityRow | undefined,
  item: PullItem,
  local: LocalOps,
  now: number,
): { effect: MergeEffect; row?: EntityRow } {
  if (!cur) {
    if (item.deleted) return { effect: 'ignored' }
    return {
      effect: 'inserted',
      row: { collection, id: item.id, data: { ...item.data }, syncState: 'server', serverUpdatedAt: item.updatedAt, localUpdatedAt: now },
    }
  }

  if (!local.hasOps) {
    // Nothing of the user's is waiting, so the server version simply wins (this also heals rows left in
    // "needs refresh" after a discard).
    if (cur.syncState === 'server' && cur.serverUpdatedAt && compareVersions(item.updatedAt, cur.serverUpdatedAt) <= 0) return { effect: 'ignored' }
    const { remote: _drop, ...rest } = cur
    void _drop
    return {
      effect: 'updated',
      row: {
        ...rest,
        data: item.deleted ? cur.data : { ...item.data, ...keepDerived(cur.data) },
        deleted: item.deleted,
        syncState: 'server',
        serverUpdatedAt: item.updatedAt,
      },
    }
  }

  // The user has unsent changes on this row.
  if (local.hasCreate && !cur.serverUpdatedAt) return { effect: 'ignored' } // our own create, ack still to come
  if (cur.serverUpdatedAt && compareVersions(item.updatedAt, cur.serverUpdatedAt) <= 0) return { effect: 'ignored' } // echo or stale
  if (cur.remote && compareVersions(item.updatedAt, cur.remote.updatedAt) <= 0) return { effect: 'ignored' }
  return {
    effect: 'conflict',
    row: {
      ...cur,
      syncState: 'conflict',
      remote: { data: item.deleted ? {} : { ...item.data, ...keepDerived(cur.data) }, updatedAt: item.updatedAt, deleted: item.deleted },
    },
  }
}
