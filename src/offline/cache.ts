import type { HttpCacheRow, UserDb } from '@/db'

/**
 * Read cache for the existing GET endpoints. The database is already per tenant+user, so the key only adds the branch
 * scope (admins see different data per selected branch) and the exact request (path + sorted query).
 */
export function cacheKey(scope: string, path: string, params?: Record<string, string | number | boolean | undefined | null>): string {
  const q = Object.entries(params ?? {})
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => [k, String(v)] as const)
    .sort(([a], [b]) => (a < b ? -1 : 1))
  const qs = q.length ? `?${new URLSearchParams(q as unknown as string[][])}` : ''
  return `GET|${scope}|${path}${qs}`
}

export const withQuery = (path: string, params?: Record<string, string | number | boolean | undefined | null>) => {
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(params ?? {})) if (v !== undefined && v !== null && v !== '') qs.set(k, String(v))
  const s = qs.toString()
  return s ? `${path}?${s}` : path
}

const table = (db: UserDb) => db.dexie.table<HttpCacheRow, string>('httpCache')

export async function readCache<T>(db: UserDb, key: string): Promise<{ body: T; cachedAt: number } | undefined> {
  const row = await table(db).get(key)
  return row ? { body: row.body as T, cachedAt: row.cachedAt } : undefined
}

/** Never throws: a full disk must not break a screen that already has its data. */
export async function writeCache(db: UserDb, key: string, body: unknown, now = Date.now()): Promise<void> {
  try {
    await table(db).put({ key, body, cachedAt: now })
  } catch {
    /* quota or closed database: the screen keeps working from memory */
  }
}

/**
 * Takes the row with `id` out of every saved copy of the list at `path` (all branch scopes and filters), so a screen that
 * reads it from the device no longer shows a record the server has since confirmed or removed. Never throws.
 */
export async function removeFromCachedLists(db: UserDb, path: string, id: string): Promise<void> {
  try {
    const t = table(db)
    const rows = await t.toCollection().filter((r) => r.key.split('|')[2]?.split('?')[0] === path && Array.isArray(r.body)).toArray()
    for (const r of rows) {
      const left = (r.body as { id?: string }[]).filter((x) => x.id !== id)
      if (left.length !== (r.body as unknown[]).length) await t.put({ ...r, body: left })
    }
  } catch {
    /* the list refreshes from the server when it is next online */
  }
}
