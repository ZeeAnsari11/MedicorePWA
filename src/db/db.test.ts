import Dexie from 'dexie'
import { vi } from 'vitest'
import { LockedError, WrongSecretError } from '@/security/crypto'
import { openTestDb, makeOp, resetDatabases } from '@/test/db'
import { accountDbName, DbTooNewError, StorageFullError, UserDb, type Migration, MIGRATIONS } from '@/db'

afterEach(resetDatabases)

describe('per-account databases', () => {
  it('derives stable, distinct names and keeps users isolated', async () => {
    expect(await accountDbName('t1', 'u1')).toBe(await accountDbName('t1', 'u1'))
    expect(await accountDbName('t1', 'u1')).not.toBe(await accountDbName('t1', 'u2'))
    expect(await accountDbName('t1', 'u1')).not.toBe(await accountDbName('t2', 'u1'))

    const a = await openTestDb('u1')
    const b = await openTestDb('u2')
    await a.outbox.add(makeOp())
    expect(await a.outbox.list()).toHaveLength(1)
    expect(await b.outbox.list()).toHaveLength(0)
  })

  it('gives each database one stable device id', async () => {
    const a = await openTestDb()
    expect(await a.deviceId()).toBe(await a.deviceId())
  })
})

describe('outbox', () => {
  it('adds, reads, updates and counts; reports unconfirmed work via the change callback', async () => {
    const seen: Array<{ pending: number; needsAttention: number }> = []
    const db = await openTestDb('u1', 't1', (c) => seen.push(c))
    const op = makeOp()
    await db.outbox.add(op)
    expect((await db.outbox.get(op.opId))?.payload).toEqual(op.payload)
    expect(await db.outbox.unconfirmedCount()).toBe(1)

    await db.outbox.update(op.opId, { status: 'rejected', lastError: { code: 'STOCK_SHORT', message: 'x', at: 1 } })
    expect(await db.outbox.unconfirmedCount()).toBe(0)
    expect((await db.outbox.counts()).rejected).toBe(1)

    await db.outbox.update(op.opId, { status: 'applied' })
    await vi.waitFor(() => expect(seen.at(-1)).toEqual({ pending: 0, needsAttention: 0 }))
    expect(seen.some((c) => c.pending === 1)).toBe(true)
    expect(seen.some((c) => c.needsAttention === 1)).toBe(true)
  })

  it('refuses a duplicate opId', async () => {
    const db = await openTestDb()
    const op = makeOp()
    await db.outbox.add(op)
    await expect(db.outbox.add(op)).rejects.toThrow(/already exists/)
  })

  it('applies concurrent updates without losing either (compare-and-set)', async () => {
    const db = await openTestDb()
    const op = makeOp()
    await db.outbox.add(op)
    await Promise.all([
      db.outbox.update(op.opId, { attempts: 3 }),
      db.outbox.update(op.opId, { nextAttemptAt: 99 }),
      db.outbox.update(op.opId, { lastError: { code: 'NET', message: 'm', at: 5 } }),
    ])
    const got = await db.outbox.get(op.opId)
    expect(got).toMatchObject({ attempts: 3, nextAttemptAt: 99, lastError: { code: 'NET' } })
  })

  it('lists oldest first and filters by status', async () => {
    const db = await openTestDb()
    const a = makeOp({ createdAt: 30 })
    const b = makeOp({ createdAt: 10 })
    const c = makeOp({ createdAt: 20, status: 'rejected' })
    for (const o of [a, b, c]) await db.outbox.add(o)
    expect((await db.outbox.list()).map((o) => o.opId)).toEqual([b.opId, c.opId, a.opId])
    expect((await db.outbox.list('pending')).map((o) => o.opId)).toEqual([b.opId, a.opId])
  })
})

describe('entities', () => {
  it('stores and lists per collection', async () => {
    const db = await openTestDb()
    await db.entities.put({ collection: 'customers', id: 'c1', data: { name: 'A' }, syncState: 'local', localUpdatedAt: 1 })
    await db.entities.put({ collection: 'products', id: 'p1', data: { name: 'P' }, syncState: 'server', localUpdatedAt: 1 })
    expect((await db.entities.list('customers')).map((r) => r.id)).toEqual(['c1'])
    expect((await db.entities.get('products', 'p1'))?.data.name).toBe('P')
  })

  it('overwrites an existing row', async () => {
    const db = await openTestDb()
    const row = { collection: 'customers', id: 'c1', data: { name: 'A' }, syncState: 'local' as const, localUpdatedAt: 1 }
    await db.entities.put(row)
    await db.entities.put({ ...row, data: { name: 'B' } })
    expect((await db.entities.get('customers', 'c1'))?.data.name).toBe('B')
    expect(await db.entities.list('customers')).toHaveLength(1)
  })
})

describe('L2 protection', () => {
  const rawRows = (db: UserDb, table: string) => db.dexie.table(table).toArray()

  it('stores sealed fields as ciphertext, not plaintext, and reads them back when unlocked', async () => {
    const db = await openTestDb()
    const op = makeOp()
    await db.entities.put({ collection: 'customers', id: 'c1', data: { name: 'Ali Traders', phone: '0300-1234567' }, syncState: 'local', localUpdatedAt: 1 })
    await db.outbox.add(op)

    await db.enableProtection('482915') // re-seals what already exists

    const rawOps = JSON.stringify(await rawRows(db, 'outbox'))
    const rawEntities = JSON.stringify(await rawRows(db, 'entities'))
    expect(rawOps).not.toContain('S3CRET-PAYLOAD')
    expect(rawEntities).not.toContain('0300-1234567')
    // index/search fields remain plaintext by design
    expect(rawEntities).toContain('Ali Traders')

    expect((await db.outbox.get(op.opId))?.payload).toEqual(op.payload)
    expect((await db.entities.get('customers', 'c1'))?.data.phone).toBe('0300-1234567')
  })

  it('seals new writes after enabling', async () => {
    const db = await openTestDb()
    await db.enableProtection('482915')
    await db.outbox.add(makeOp())
    expect(JSON.stringify(await rawRows(db, 'outbox'))).not.toContain('S3CRET-PAYLOAD')
  })

  it('refuses to read sealed rows while locked, then works after unlock; wrong secret is rejected', async () => {
    const db = await openTestDb()
    const op = makeOp()
    await db.outbox.add(op)
    await db.enableProtection('482915')

    // simulate an app restart: a new handle reads the persisted crypto config
    const name = db.name
    db.close()
    const reopened = await UserDb.openNamed(name, { kdfIterations: 1000 })
    expect(reopened.protector.level).toBe('L2')
    expect(reopened.protector.unlocked).toBe(false)
    await expect(reopened.outbox.list()).rejects.toBeInstanceOf(LockedError)
    // status counts do not need decryption (plaintext index)
    expect(await reopened.outbox.unconfirmedCount()).toBe(1)

    await expect(reopened.protector.unlock('000000')).rejects.toBeInstanceOf(WrongSecretError)
    await reopened.protector.unlock('482915')
    expect((await reopened.outbox.get(op.opId))?.payload).toEqual(op.payload)
    reopened.close()
  })

  it('changeSecret keeps data readable under the new secret only', async () => {
    const db = await openTestDb()
    const op = makeOp()
    await db.enableProtection('482915')
    await db.outbox.add(op)
    await db.changeSecret('482915', '135790')

    const name = db.name
    db.close()
    const reopened = await UserDb.openNamed(name, { kdfIterations: 1000 })
    await expect(reopened.protector.unlock('482915')).rejects.toBeInstanceOf(WrongSecretError)
    await reopened.protector.unlock('135790')
    expect((await reopened.outbox.get(op.opId))?.payload).toEqual(op.payload)
    reopened.close()
  })

  it('rejects a sealed blob copied onto another row', async () => {
    const db = await openTestDb()
    const a = makeOp()
    const b = makeOp()
    await db.enableProtection('482915')
    await db.outbox.add(a)
    await db.outbox.add(b)
    const table = db.dexie.table('outbox')
    const rowA = await table.get(a.opId)
    await table.update(b.opId, { _sealed: rowA._sealed })
    await expect(db.outbox.get(b.opId)).rejects.toBeTruthy()
  })
})

describe('migrations and version safety', () => {
  it('upgrades v1 → v2 keeping data and running the upgrade step', async () => {
    const name = 'medicore-migration-test'
    const v1 = await UserDb.openNamed(name, { migrations: MIGRATIONS.slice(0, 1) })
    await v1.entities.put({ collection: 'customers', id: 'c1', data: { name: 'A' }, syncState: 'server', localUpdatedAt: 1 })
    v1.close()

    const v2: Migration = {
      version: 3,
      stores: { entities: '[collection+id], collection, [collection+syncState], [collection+serverUpdatedAt], localUpdatedAt' },
      upgrade: (tx) =>
        tx.table('entities').toCollection().modify((r: { data: Record<string, unknown> }) => {
          r.data.migrated = true
        }),
    }
    const upgraded = await UserDb.openNamed(name, { migrations: [...MIGRATIONS, v2] })
    expect((await upgraded.entities.get('customers', 'c1'))?.data).toEqual({ name: 'A', migrated: true })
    upgraded.close()
    await Dexie.delete(name)
  })

  it('reports a newer-than-code database instead of touching it', async () => {
    const name = 'medicore-newer-test'
    const future: Migration = { version: 5, stores: { extra: 'id' } }
    const newer = await UserDb.openNamed(name, { migrations: [...MIGRATIONS, future] })
    newer.close()
    await expect(UserDb.openNamed(name)).rejects.toBeInstanceOf(DbTooNewError)
    await Dexie.delete(name)
  })
})

describe('storage pressure', () => {
  it('turns a quota error into StorageFullError without losing the existing data', async () => {
    const db = await openTestDb()
    const keep = makeOp()
    await db.outbox.add(keep)

    const quota = Object.assign(new Error('full'), { name: 'QuotaExceededError' })
    const table = db.dexie.table('outbox')
    const spy = vi.spyOn(table, 'add').mockRejectedValueOnce(quota)
    await expect(db.outbox.add(makeOp())).rejects.toBeInstanceOf(StorageFullError)
    spy.mockRestore()
    expect(await db.outbox.list()).toHaveLength(1)
  })

  it('caps the sync history', async () => {
    const db = await openTestDb()
    await db.dexie.table('syncLog').bulkAdd(Array.from({ length: 1200 }, (_, i) => ({ at: i, kind: 'info', message: `m${i}` })))
    await db.syncLog.add({ kind: 'info', message: 'trigger trim' })
    expect(await db.dexie.table('syncLog').count()).toBeLessThanOrEqual(1001)
    expect((await db.syncLog.recent(1))[0].message).toBe('trigger trim')
  })
})
