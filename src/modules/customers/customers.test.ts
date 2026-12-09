import { afterEach, describe, expect, it, vi } from 'vitest'
import type { UserDb } from '@/db'
import { SyncEngine } from '@/sync/engine'
import { HttpTransport } from '@/sync/http-transport'
import { createContractServer, type ContractServer } from '@/test/contract-server'
import { openTestDb, resetDatabases } from '@/test/db'
import { mockApi } from '@/test/mock-api'
import { CustomerNotFoundError, createCustomer, deleteCustomer, listCustomers, updateCustomer, type CustomerInput, type Scope } from './customers'

afterEach(async () => {
  vi.unstubAllGlobals()
  await resetDatabases()
})

const scope: Scope = { tenantId: 't1', userId: 'u1', branchId: 'b1' }
const ali: CustomerInput = { name: 'Ali Traders', phone: '0300-1234567', address: 'Main Rd', territory: 'North', city: 'Lahore' }
let clock = 5_000_000

function setup(db: UserDb, server: ContractServer = createContractServer()) {
  mockApi(server.routes())
  const engine = new SyncEngine({
    db,
    account: { tenantId: 't1', userId: 'u1' },
    transport: new HttpTransport(),
    isOnline: () => true,
    now: () => clock,
    backoff: { rng: () => 0.5 },
  })
  return { server, engine }
}

describe('customers: local-first writes', () => {
  it('create saves the op and the row together, with a client id the server keeps', async () => {
    const db = await openTestDb()
    const c = await createCustomer(db, scope, ali)
    expect(c).toMatchObject({ name: 'Ali Traders', syncState: 'local', branchId: 'b1' })
    expect(await db.outbox.counts()).toMatchObject({ pending: 1 })
    expect((await db.outbox.list())[0]).toMatchObject({ type: 'customer.create', clientId: c.id, ownerUserId: 'u1', tenantId: 't1' })
    expect((await listCustomers(db)).map((x) => x.id)).toEqual([c.id])
  })

  it('validates like the backend DTOs and queues nothing when invalid', async () => {
    const db = await openTestDb()
    await expect(createCustomer(db, scope, { ...ali, name: 'A' })).rejects.toThrow()
    await expect(createCustomer(db, scope, { ...ali, city: '  ' })).rejects.toThrow()
    expect(await db.outbox.counts()).toMatchObject({ pending: 0 })
    expect(await listCustomers(db)).toEqual([])
  })

  it('searches by name, code and city, and hides deleted customers', async () => {
    const db = await openTestDb()
    const a = await createCustomer(db, scope, ali)
    await createCustomer(db, scope, { ...ali, name: 'Zed Store', city: 'Karachi', code: 'Z-1' })
    expect((await listCustomers(db, 'karachi')).map((c) => c.name)).toEqual(['Zed Store'])
    expect((await listCustomers(db, 'z-1')).length).toBe(1)
    await deleteCustomer(db, scope, a.id)
    expect((await listCustomers(db)).map((c) => c.name)).toEqual(['Zed Store'])
  })

  it('refuses to edit or delete something that is not there', async () => {
    const db = await openTestDb()
    await expect(updateCustomer(db, scope, 'nope', { name: 'Xy' })).rejects.toBeInstanceOf(CustomerNotFoundError)
    await expect(deleteCustomer(db, scope, 'nope')).rejects.toBeInstanceOf(CustomerNotFoundError)
  })

  it('keeps each tenant/user device database separate', async () => {
    const d1 = await openTestDb('u1', 't1')
    const d2 = await openTestDb('u2', 't1')
    await createCustomer(d1, scope, ali)
    expect(await listCustomers(d2)).toEqual([])
    expect((await d2.outbox.counts()).pending).toBe(0)
  })
})

describe('customers: end to end against the contract server', () => {
  it('offline create → sync → confirmed, same id on both sides, no id rewriting', async () => {
    const db = await openTestDb()
    const c = await createCustomer(db, scope, ali)
    const { server, engine } = setup(db)
    expect(await engine.syncNow()).toMatchObject({ status: 'done', applied: 1 })
    expect(server.customers.get(c.id)).toMatchObject({ name: 'Ali Traders', tenantId: 't1' })
    const row = (await db.entities.get('customers', c.id))!
    expect(row).toMatchObject({ syncState: 'server', serverUpdatedAt: server.customers.get(c.id)!.updatedAt })
    expect(await db.idmap.list()).toEqual([])
  })

  it('create then edit then delete queued offline all land in order without false conflicts', async () => {
    const db = await openTestDb()
    const c = await createCustomer(db, scope, ali)
    await updateCustomer(db, scope, c.id, { city: 'Multan' })
    await updateCustomer(db, scope, c.id, { name: 'Ali & Sons' })
    const { server, engine } = setup(db)
    expect(await engine.syncNow()).toMatchObject({ applied: 3, rejected: 0 })
    expect(server.customers.get(c.id)).toMatchObject({ city: 'Multan', name: 'Ali & Sons' })

    await deleteCustomer(db, scope, c.id)
    await engine.syncNow()
    expect(server.customers.get(c.id)!.deletedAt).not.toBeNull() // soft delete
    expect(server.customers.size).toBe(1)
  })

  it('chained edits made against a confirmed record keep a valid concurrency token', async () => {
    const db = await openTestDb()
    const c = await createCustomer(db, scope, ali)
    const { server, engine } = setup(db)
    await engine.syncNow()
    await updateCustomer(db, scope, c.id, { city: 'A-city' })
    await updateCustomer(db, scope, c.id, { city: 'B-city' }) // both made against the same server version
    expect(await engine.syncNow()).toMatchObject({ applied: 2, rejected: 0 })
    expect(server.customers.get(c.id)!.city).toBe('B-city')
  })

  it('an edit on top of someone else\'s newer version is rejected as a conflict and nothing is lost', async () => {
    const db = await openTestDb()
    const c = await createCustomer(db, scope, ali)
    const { server, engine } = setup(db)
    await engine.syncNow()
    server.customers.get(c.id)!.updatedAt = '2030-01-01T00:00:00.000Z' // another device changed it
    await updateCustomer(db, scope, c.id, { city: 'Mine' })
    expect(await engine.syncNow()).toMatchObject({ rejected: 1 })
    const [op] = (await db.outbox.list('rejected'))
    expect(op.lastError).toMatchObject({ code: 'conflict' })
    // the refusal carried the server's current version, kept beside the user's edit as "theirs"
    expect((await db.entities.get('customers', c.id))!).toMatchObject({
      syncState: 'conflict',
      data: { city: 'Mine' },
      remote: { deleted: false, data: { city: 'Lahore' } },
    })
    expect(server.customers.get(c.id)!.city).toBe('Lahore')

    // user chooses to discard: nothing of theirs is left, so the server's version is adopted
    await engine.discardOp(op.opId, { confirmed: true })
    expect((await db.entities.get('customers', c.id))!).toMatchObject({ syncState: 'server', data: { city: 'Lahore' } })
  })

  it('a response lost after the server committed is resent and applied exactly once', async () => {
    const db = await openTestDb()
    const c = await createCustomer(db, scope, ali)
    const { server, engine } = setup(db)
    server.faults.push({ afterApply: true, reply: { status: 503 } }) // write committed, client sees 503
    expect(await engine.syncNow()).toMatchObject({ retried: 1, applied: 0 })
    expect(server.customers.has(c.id)).toBe(true)
    expect((await db.outbox.list())[0].status).toBe('failed_retryable') // not "synced" on a guess

    clock += 10 * 60_000
    expect(await engine.syncNow()).toMatchObject({ applied: 1 })
    expect(server.applied).toHaveLength(1)
    expect(server.requests).toHaveLength(2)
    expect((await db.entities.get('customers', c.id))!.syncState).toBe('server')
  })

  it('a server validation refusal is kept for the user, blocks nothing it should not, and can be fixed and resent', async () => {
    const db = await openTestDb()
    const c = await createCustomer(db, scope, ali)
    const { server, engine } = setup(db)
    server.faults.push({ reply: { status: 422, body: { status: 'rejected', code: 'validation_failed', message: 'Phone is invalid' } } })
    expect(await engine.syncNow()).toMatchObject({ rejected: 1 })
    const [op] = await db.outbox.list('rejected')
    expect(op.lastError!.message).toBe('Phone is invalid')
    expect(server.customers.size).toBe(0)

    await engine.editOp(op.opId, { payload: { ...ali, phone: '0300-7654321' } })
    expect(await engine.syncNow()).toMatchObject({ applied: 1 })
    expect(server.customers.get(c.id)!.phone).toBe('0300-7654321')
  })

  it('permission lost while offline: refused as forbidden, the op stays on the device', async () => {
    const db = await openTestDb()
    await createCustomer(db, scope, ali)
    const { server, engine } = setup(db, createContractServer({ permissions: [] }))
    expect(await engine.syncNow()).toMatchObject({ rejected: 1 })
    expect((await db.outbox.list('rejected'))[0].lastError!.code).toBe('forbidden')
    expect(server.customers.size).toBe(0)
  })

  it('discarding a never-sent create removes the phantom customer', async () => {
    const db = await openTestDb()
    const c = await createCustomer(db, scope, ali)
    const { engine } = setup(db)
    const [op] = await db.outbox.list()
    await engine.discardOp(op.opId, { confirmed: true })
    expect(await db.entities.get('customers', c.id)).toBeUndefined()
  })

  it('discarding a pending delete brings the customer back', async () => {
    const db = await openTestDb()
    const c = await createCustomer(db, scope, ali)
    const { engine } = setup(db)
    await engine.syncNow()
    await deleteCustomer(db, scope, c.id)
    expect(await listCustomers(db)).toEqual([])
    const [op] = await db.outbox.list('pending')
    await engine.discardOp(op.opId, { confirmed: true })
    expect((await listCustomers(db)).map((x) => x.id)).toEqual([c.id])
  })

  it('a network outage leaves everything pending and sends nothing twice later', async () => {
    const db = await openTestDb()
    await createCustomer(db, scope, ali)
    const { server, engine } = setup(db)
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('down')))
    const r = await engine.syncNow()
    expect(r.status).toBe('network')
    mockApi(server.routes())
    clock += 10 * 60_000
    await engine.syncNow()
    expect(server.applied).toHaveLength(1)
  })
})
