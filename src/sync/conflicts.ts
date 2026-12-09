import type { OpMeta, UserDb } from '@/db'
import { ConflictResolutionError, OpInFlightError } from './errors'

type Ctx = {
  db: UserDb
  now: () => number
  indexMine: () => Promise<OpMeta[]>
  log: (kind: 'info', message: string, opId?: string, detail?: unknown) => Promise<void>
}

async function load(ctx: Ctx, entity: string, id: string) {
  const row = await ctx.db.entities.get(entity, id)
  if (!row || row.syncState !== 'conflict' || !row.remote) throw new ConflictResolutionError('There is no conflict to resolve for this record.')
  const ops = (await ctx.indexMine()).filter((o) => o.entity === entity && o.clientId === id && o.status !== 'applied')
  if (ops.some((o) => o.status === 'inflight')) throw new OpInFlightError()
  return { row, ops }
}

/**
 * "Keep mine": the user's queued changes stay and are re-based onto the server version they were in conflict with, then
 * sent. Only the fields they actually changed are sent (ops are patches), so the other side's edits to other fields survive.
 * Not offered when the server record was deleted: the same id cannot be created again.
 */
export async function keepMine(ctx: Ctx, entity: string, id: string): Promise<void> {
  const { row, ops } = await load(ctx, entity, id)
  const remote = row.remote!
  if (remote.deleted) throw new ConflictResolutionError('The record was deleted on the server. Choose "Take theirs" or discard your changes.')
  for (const o of ops) {
    const full = await ctx.db.outbox.get(o.opId)
    if (!full) continue
    const touches = /\.(update|delete)$/.test(full.type)
    await ctx.db.outbox.updateIf(o.opId, (r) => r.status !== 'applied' && r.status !== 'inflight', {
      ...(touches ? { expect: { ...(full.expect as object | undefined), updatedAt: remote.updatedAt } } : {}),
      status: 'pending', // 'blocked' is derived and recomputed by the planner
      attempts: 0,
      nextAttemptAt: undefined,
      lastError: undefined,
    })
  }
  await ctx.db.entities.mutate(entity, id, (cur) => {
    if (!cur || !cur.remote) return undefined
    const { remote: _drop, ...rest } = cur
    void _drop
    return { ...rest, syncState: 'local', serverUpdatedAt: remote.updatedAt }
  })
  await ctx.log('info', `Conflict on ${entity} ${id}: kept the user's version`, undefined, { rebasedOn: remote.updatedAt, ops: ops.length })
}

/**
 * "Take theirs": the unsent changes for this record are discarded (only after explicit confirmation, and logged) and the
 * server version is adopted.
 */
export async function takeTheirs(ctx: Ctx, entity: string, id: string, opts: { confirmed: boolean }): Promise<void> {
  if (opts?.confirmed !== true) throw new Error('Discarding your changes needs explicit confirmation.')
  const { row, ops } = await load(ctx, entity, id)
  const remote = row.remote!
  for (const o of ops) {
    await ctx.log('info', `Discarded by user (took server version): ${o.type} (${o.status}, ${o.attempts} attempts)`, o.opId, {
      entity,
      clientId: id,
      lastError: o.lastError,
    })
    await ctx.db.outbox.remove(o.opId)
  }
  await ctx.db.entities.mutate(entity, id, (cur) => {
    if (!cur || !cur.remote) return undefined
    const { remote: _drop, ...rest } = cur
    void _drop
    return {
      ...rest,
      data: remote.deleted ? cur.data : { ...remote.data, ...(cur.data.outstandingBalance !== undefined ? { outstandingBalance: cur.data.outstandingBalance } : {}) },
      deleted: remote.deleted,
      syncState: 'server',
      serverUpdatedAt: remote.updatedAt,
      localUpdatedAt: ctx.now(),
    }
  })
  await ctx.log('info', `Conflict on ${entity} ${id}: took the server version`, undefined, { discardedOps: ops.length })
}
