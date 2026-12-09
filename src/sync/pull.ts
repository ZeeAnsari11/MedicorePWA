import type { OpMeta, UserDb } from '@/db'
import type { PullCollection } from './collections'
import { mergeVersion, type LocalOps } from './merge'
import type { PullItem, PullOutcome, SyncTransport } from './transport'

export type PullStatus = 'ok' | 'unsupported' | 'forbidden' | 'auth' | 'retry' | 'network' | 'stopped' | 'error'
export type PullResult = {
  status: PullStatus
  pulled: number
  conflicts: number
  retryAfterMs?: number
  forbidden: string[]
}

export type PullCtx = {
  db: UserDb
  transport: SyncTransport
  /** Branch id or 'all'; part of every cursor key so scopes never share a position (contract §3, §8). */
  scope: string
  collections: PullCollection[]
  limit: number
  now: () => number
  timeoutMs: number
  indexMine: () => Promise<OpMeta[]>
  isStopped: () => boolean
  log: (kind: 'info' | 'pull' | 'conflict' | 'error', message: string, detail?: unknown) => Promise<void>
  /** Skip derived (full-snapshot) feeds if one succeeded more recently than this. */
  derivedState: { lastAt: number; minIntervalMs: number }
  /** Collections the server refused us; not retried until the engine is recreated (sign-in). */
  denied: Set<string>
}

const MAX_PAGES = 10_000

const cursorKey = (c: PullCollection, scope: string) => `${c.name}|${scope}`
const seenKey = (key: string) => `pullSeen|${key}`

function localOps(ops: OpMeta[]): Map<string, LocalOps> {
  const m = new Map<string, LocalOps>()
  for (const o of ops) {
    if (o.status === 'applied') continue
    const k = `${o.entity}|${o.clientId}`
    const cur = m.get(k) ?? { hasOps: false, hasCreate: false }
    m.set(k, { hasOps: true, hasCreate: cur.hasCreate || o.type.endsWith('.create') })
  }
  return m
}

async function fetchPage(ctx: PullCtx, collection: string, cursor: string | null): Promise<PullOutcome> {
  const ctrl = new AbortController()
  let t: ReturnType<typeof setTimeout>
  const timeout = new Promise<PullOutcome>((resolve) => {
    t = setTimeout(() => {
      ctrl.abort()
      resolve({ kind: 'retryable', code: 'timeout', network: true })
    }, ctx.timeoutMs)
  })
  const req = ctx.transport.pull!({ collection, cursor, limit: ctx.limit, signal: ctrl.signal }).catch(
    (e: Error): PullOutcome => ({ kind: 'retryable', code: 'client_error', message: e.message, network: true }),
  )
  return Promise.race([req, timeout]).finally(() => clearTimeout(t))
}

async function applyEntities(ctx: PullCtx, c: PullCollection, items: PullItem[], counts: { pulled: number; conflicts: number }) {
  const local = localOps(await ctx.indexMine())
  for (const item of items) {
    let effect = 'ignored'
    // mutate() re-reads the row at write time, so an edit made while this page was in flight is never overwritten.
    await ctx.db.entities.mutate(c.entity, item.id, (cur) => {
      const r = mergeVersion(c.entity, cur, item, local.get(`${c.entity}|${item.id}`) ?? { hasOps: false, hasCreate: false }, ctx.now())
      effect = r.effect
      return r.row
    })
    if (effect === 'inserted' || effect === 'updated') counts.pulled++
    if (effect === 'conflict') {
      counts.conflicts++
      await ctx.log('conflict', `Server has a newer version of ${c.entity} ${item.id}; your unsent changes were kept.`, { id: item.id, updatedAt: item.updatedAt })
    }
  }
}

async function applyDerived(ctx: PullCtx, c: PullCollection, items: PullItem[]) {
  for (const item of items) {
    if (item.deleted || !item.data) continue
    const patch = item.data
    await ctx.db.entities.mutate(c.entity, item.id, (cur) => {
      if (!cur || cur.deleted) return undefined
      if (Object.keys(patch).every((k) => cur.data[k] === patch[k])) return undefined // avoid rewriting unchanged rows
      return { ...cur, data: { ...cur.data, ...patch } } // sync state and version token deliberately untouched
    })
  }
}

/**
 * Removes server-confirmed rows that a COMPLETE snapshot no longer contains (deleted/forgotten server-side). Only rows
 * of this scope, confirmed no later than `settledThrough`, are considered, and rows with unsent work are never
 * removed: those become conflicts against a deleted server record instead.
 */
async function sweep(ctx: PullCtx, c: PullCollection, seen: Set<string>, settledThrough: string, counts: { conflicts: number }) {
  const local = localOps(await ctx.indexMine())
  for (const row of await ctx.db.entities.list(c.entity)) {
    if (seen.has(row.id) || !row.serverUpdatedAt) continue
    if (compareSettled(row.serverUpdatedAt, settledThrough) > 0) continue
    const inScope = ctx.scope === 'all' || row.data.branchId === ctx.scope
    if (!inScope) continue
    const hasOps = local.get(`${c.entity}|${row.id}`)?.hasOps
    if (row.syncState === 'server' && !hasOps) {
      await ctx.db.entities.deleteIf(c.entity, row.id, (r) => r.syncState === 'server' && r.serverUpdatedAt === row.serverUpdatedAt)
    } else if (row.syncState === 'local' && hasOps) {
      await ctx.db.entities.mutate(c.entity, row.id, (cur) =>
        cur && cur.syncState === 'local' && cur.serverUpdatedAt === row.serverUpdatedAt
          ? { ...cur, syncState: 'conflict', remote: { data: {}, updatedAt: settledThrough, deleted: true } }
          : undefined,
      )
      counts.conflicts++
      await ctx.log('conflict', `${c.entity} ${row.id} no longer exists on the server; your unsent changes were kept.`, { id: row.id })
    }
  }
}
const compareSettled = (a: string, b: string) => Date.parse(a) - Date.parse(b)

type Fail = Pick<PullResult, 'status' | 'retryAfterMs'>

async function pullEntities(ctx: PullCtx, c: PullCollection, counts: { pulled: number; conflicts: number }, restarted = false): Promise<Fail | null> {
  const key = cursorKey(c, ctx.scope)
  const stored = await ctx.db.cursors.get(key)
  let cursor = stored?.cursor || null
  let snapshot = cursor === null || stored?.snapshot === true
  let seen = new Set<string>(snapshot && cursor ? ((await ctx.db.meta.get<string[]>(seenKey(key))) ?? []) : [])
  if (cursor === null) await ctx.db.meta.delete(seenKey(key))

  for (let page = 0; page < MAX_PAGES; page++) {
    if (ctx.isStopped()) return { status: 'stopped' }
    const out = await fetchPage(ctx, c.name, cursor)
    switch (out.kind) {
      case 'auth':
        return { status: 'auth' }
      case 'forbidden':
        ctx.denied.add(c.name)
        await ctx.log('error', `No permission to read ${c.name}; local data kept.`)
        return null
      case 'cursor_expired':
        if (restarted) return { status: 'retry' }
        // Only the position is dropped. Local rows stay until a complete snapshot proves they are gone.
        await ctx.db.cursors.set({ collection: key, cursor: null, syncedAt: ctx.now(), snapshot: false })
        await ctx.db.meta.delete(seenKey(key))
        await ctx.log('info', `Re-reading ${c.name} from scratch (the saved position expired).`)
        return pullEntities(ctx, c, counts, true)
      case 'retryable':
        return { status: out.network ? 'network' : 'retry', retryAfterMs: out.retryAfterMs }
      case 'page': {
        await applyEntities(ctx, c, out.items, counts)
        const snapshotNow = out.mode === 'snapshot'
        if (snapshotNow && !snapshot) snapshot = true
        if (snapshotNow) {
          for (const i of out.items) seen.add(i.id)
          await ctx.db.meta.set(seenKey(key), [...seen])
        }
        // The position moves only after the page is stored: a crash in between re-reads the page (idempotent).
        const inProgress = snapshotNow && !out.snapshotComplete
        await ctx.db.cursors.set({ collection: key, cursor: out.cursor || null, syncedAt: ctx.now(), snapshot: inProgress })
        cursor = out.cursor || null
        if (snapshotNow && out.snapshotComplete) {
          if (out.settledThrough) await sweep(ctx, c, seen, out.settledThrough, counts)
          await ctx.db.meta.delete(seenKey(key))
          seen = new Set()
          snapshot = false
        }
        if (!out.hasMore) return null
      }
    }
  }
  return { status: 'retry' }
}

async function pullDerived(ctx: PullCtx, c: PullCollection): Promise<Fail | null> {
  let cursor: string | null = null
  for (let page = 0; page < MAX_PAGES; page++) {
    if (ctx.isStopped()) return { status: 'stopped' }
    const out = await fetchPage(ctx, c.name, cursor)
    if (out.kind === 'auth') return { status: 'auth' }
    if (out.kind === 'forbidden') {
      ctx.denied.add(c.name)
      return null
    }
    if (out.kind === 'cursor_expired') return { status: 'retry' }
    if (out.kind === 'retryable') return { status: out.network ? 'network' : 'retry', retryAfterMs: out.retryAfterMs }
    await applyDerived(ctx, c, out.items)
    if (!out.hasMore) return null
    cursor = out.cursor
  }
  return { status: 'retry' }
}

/** One pull cycle over every configured collection. Never throws for server/network trouble; local data is only ever added to or marked. */
export async function runPull(ctx: PullCtx): Promise<PullResult> {
  const res: PullResult = { status: 'ok', pulled: 0, conflicts: 0, forbidden: [] }
  if (!ctx.transport.pull) return { ...res, status: 'unsupported' }
  const counts = { pulled: 0, conflicts: 0 }
  for (const c of ctx.collections) {
    if (ctx.denied.has(c.name)) continue
    if (c.kind === 'derived' && ctx.now() - ctx.derivedState.lastAt < ctx.derivedState.minIntervalMs) continue
    const fail = c.kind === 'entities' ? await pullEntities(ctx, c, counts) : await pullDerived(ctx, c)
    if (fail) return { ...res, ...counts, status: fail.status, retryAfterMs: fail.retryAfterMs, forbidden: [...ctx.denied] }
    if (c.kind === 'derived' && !ctx.denied.has(c.name)) ctx.derivedState.lastAt = ctx.now()
  }
  return { ...res, ...counts, forbidden: [...ctx.denied] }
}
