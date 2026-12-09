import type { UserDb } from '@/db'

type Lease = { owner: string; expiresAt: number }
const KEY = 'syncLease'

/**
 * Cross-tab single flight. `navigator.locks` is released by the browser if a tab crashes; where it is missing
 * we fall back to a lease row taken inside one IndexedDB transaction (atomic across tabs) that expires on its own.
 * Returns a release function, or null when someone else is syncing.
 */
export async function acquireSyncLock(db: UserDb, owner: string, now: () => number, ttlMs: number): Promise<(() => Promise<void>) | null> {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks
  if (locks) {
    return new Promise((resolve) => {
      let release!: () => void
      const held = new Promise<void>((r) => (release = r))
      void locks.request(`medicore-sync:${db.name}`, { ifAvailable: true }, (lock) => {
        if (!lock) {
          resolve(null)
          return undefined
        }
        resolve(async () => release())
        return held
      })
    })
  }
  const meta = db.dexie.table<{ key: string; value: Lease }, string>('meta')
  const won = await db.dexie.transaction('rw', meta, async () => {
    const cur = (await meta.get(KEY))?.value
    if (cur && cur.expiresAt > now() && cur.owner !== owner) return false
    await meta.put({ key: KEY, value: { owner, expiresAt: now() + ttlMs } })
    return true
  })
  if (!won) return null
  return async () => {
    await db.dexie.transaction('rw', meta, async () => {
      if ((await meta.get(KEY))?.value.owner === owner) await meta.delete(KEY)
    })
  }
}

/** Extends the lease between ops so a long queue never loses it to expiry. No-op for navigator.locks. */
export async function renewLease(db: UserDb, owner: string, now: () => number, ttlMs: number): Promise<void> {
  if ((globalThis.navigator as Navigator | undefined)?.locks) return
  const meta = db.dexie.table<{ key: string; value: Lease }, string>('meta')
  await db.dexie.transaction('rw', meta, async () => {
    if ((await meta.get(KEY))?.value.owner === owner) await meta.put({ key: KEY, value: { owner, expiresAt: now() + ttlMs } })
  })
}
