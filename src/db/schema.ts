import Dexie, { type Transaction } from 'dexie'

/**
 * Schema history. Never edit a released migration; append a new one.
 * `stores` lists only tables whose definition changes (Dexie merges versions); `null` deletes a table.
 * `upgrade` runs once inside the version-change transaction (no WebCrypto/awaiting non-IDB promises there).
 */
export type Migration = {
  version: number
  stores: Record<string, string | null>
  upgrade?: (tx: Transaction) => void | PromiseLike<unknown>
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    stores: {
      meta: 'key',
      outbox: 'opId, status, createdAt, [status+createdAt], clientId, entity',
      entities: '[collection+id], collection, [collection+syncState], [collection+serverUpdatedAt]',
      idmap: 'clientId, canonicalId, entity',
      syncLog: '++id, at, kind, opId',
      cursors: 'collection',
    },
  },
  {
    // Read cache: the last good response of each GET endpoint, per branch scope (see src/offline/cache.ts).
    version: 2,
    stores: { httpCache: 'key' },
  },
]

export function createDexie(name: string, migrations: Migration[] = MIGRATIONS): Dexie {
  const db = new Dexie(name)
  for (const m of [...migrations].sort((a, b) => a.version - b.version)) {
    const v = db.version(m.version).stores(m.stores)
    if (m.upgrade) v.upgrade(m.upgrade)
  }
  return db
}
