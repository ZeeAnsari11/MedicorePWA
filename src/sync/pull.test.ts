import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OutboxOp, UserDb } from '@/db'
import { createCustomer, deleteCustomer, listCustomers, updateCustomer, type Scope } from '@/modules/customers/customers'
import { createContractServer, type ContractServer } from '@/test/contract-server'
import { makeOp, openTestDb, resetDatabases } from '@/test/db'
import { mockApi } from '@/test/mock-api'
import { PULL_COLLECTIONS } from './collections'
import { SyncEngine, type EngineOptions } from './engine'
import { ConflictResolutionError } from './errors'
import { HttpTransport, toWire } from './http-transport'
import { runPull, type PullCtx } from './pull'
import type { PullRequest, SyncTransport } from './transport'

afterEach(async () => {
  vi.unstubAllGlobals()
  await resetDatabases()
})

let clock = 9_000_000
let n = 0
const scope: Scope = { tenantId: 't1', userId: 'u1', branchId: 'b1' }
const hdr = (k: string) => new Headers({ 'Idempotency-Key': k, 'X-Sync-Contract': '1' })
const input = { name: 'Ali', address: 'Main Rd', territory: 'North', city: 'Lahore' }

/** A customer that exists on the server only (created by "another device"). */
function serverCreate(server: ContractServer, name: string, over: Record<string, unknown> = {}, branch = 'b1') {
  const id = `srv-${++n}-${name}`
  const r = server.handle({
    headers: hdr(`seed-${id}`),
    body: { opId: `seed-${id}`, type: 'customer.create', entity: 'customers', clientId: id, branchId: branch, opSchemaVersion: 1, payload: { ...input, name: name.length < 2 ? `${name}-cust` : name, ...over } },
  })
  if ((r.body as { status: string }).status !== 'applied') throw new Error(JSON.stringify(r))
  return id
}

function engineFor(db: UserDb, server: ContractServer, over: Partial<EngineOptions> = {}) {
  mockApi(server.routes())
  return new SyncEngine({
    db, account: { tenantId: 't1', userId: 'u1' }, transport: new HttpTransport(), isOnline: () => true,
    now: () => clock, backoff: { rng: () => 0.5 }, scope: () => 'b1', ...over,
  })
}

/** Runs only the pull half (so unsent ops stay unsent while we look at the result). */
function pullOnly(db: UserDb, server: ContractServer, over: Partial<PullCtx> = {}) {
  mockApi(server.routes())
  const ctx: PullCtx = {
    db, transport: new HttpTransport(), scope: 'b1', collections: PULL_COLLECTIONS, limit: 200, now: () => clock, timeoutMs: 5000,
    indexMine: () => db.outbox.index(), isStopped: () => false,
    log: (kind, message, detail) => db.syncLog.add({ kind, message, detail }),
    derivedState: { lastAt: -Infinity, minIntervalMs: 0 }, denied: new Set(), ...over,
  }
  return { ctx, run: () => runPull(ctx) }
}

const row = (db: UserDb, id: string) => db.entities.get('customers', id)
const cursor = (db: UserDb, key = 'customers|b1') => db.cursors.get(key)
const putRow = (db: UserDb, id: string, over: Record<string, unknown> = {}) =>
  db.entities.put({ collection: 'customers', id, data: { name: id, branchId: 'b1' }, syncState: 'server', serverUpdatedAt: '2025-01-01T00:00:00.000Z', localUpdatedAt: 1, ...over })
const addOp = (db: UserDb, id: string, type: string, over: Partial<OutboxOp> = {}) =>
  db.outbox.add(makeOp({ opId: `op-${id}-${type}`, type, clientId: id, entity: 'customers', ...over }))

describe('pull: snapshot and delta', () => {
  it('reads a full snapshot in pages, then only changes', async () => {
    const db = await openTestDb()
    const server = createContractServer()
    const ids = ['A', 'B', 'C', 'D', 'E'].map((x) => serverCreate(server, x))
    const engine = engineFor(db, server, { pullLimit: 2 })
    expect(await engine.syncNow()).toMatchObject({ status: 'done', pull: 'ok', pulled: 5 })
    expect(server.pulls.filter((p) => p.collection === 'customers')).toHaveLength(3)
    for (const id of ids) expect(await row(db, id)).toMatchObject({ syncState: 'server', serverUpdatedAt: server.customers.get(id)!.updatedAt })
    expect(await cursor(db)).toMatchObject({ snapshot: false })

    server.touch(ids[0], { city: 'Multan' })
    server.remove(ids[1])
    server.pulls.length = 0
    expect(await engine.syncNow()).toMatchObject({ pull: 'ok', pulled: 2 })
    expect(server.pulls.find((p) => p.collection === 'customers')!.cursor).not.toBeNull() // a delta, not a re-read
    expect((await row(db, ids[0]))!.data.city).toBe('Multan')
    expect(await row(db, ids[1])).toMatchObject({ deleted: true, syncState: 'server' })
    expect((await listCustomers(db)).map((c) => c.id)).not.toContain(ids[1])
  })

  it('our own push is recognised when it comes back through pull', async () => {
    const db = await openTestDb()
    const c = await createCustomer(db, scope, input)
    await updateCustomer(db, scope, c.id, { city: 'Multan' })
    const engine = engineFor(db, createContractServer())
    expect(await engine.syncNow()).toMatchObject({ applied: 2, pull: 'ok', pulled: 0, conflicts: 0 })
    expect(await row(db, c.id)).toMatchObject({ syncState: 'server', data: { city: 'Multan' } })
  })

  it('re-reading a page that is already stored changes nothing', async () => {
    const db = await openTestDb()
    const server = createContractServer()
    const ids = ['A', 'B'].map((x) => serverCreate(server, x))
    const { run } = pullOnly(db, server)
    await run()
    const before = await Promise.all(ids.map((i) => row(db, i)))
    await db.cursors.set({ collection: 'customers|b1', cursor: null, syncedAt: 0 }) // forget the position
    expect(await run()).toMatchObject({ status: 'ok', pulled: 0 })
    expect(await Promise.all(ids.map((i) => row(db, i)))).toEqual(before)
  })

  it('a malformed page is not applied, not trusted, and does not move the cursor', async () => {
    const db = await openTestDb()
    const server = createContractServer()
    serverCreate(server, 'A')
    const engine = engineFor(db, server)
    server.pullFaults.push({ status: 200, body: { status: 'ok', mode: 'delta', items: [{ id: 'x' }], cursor: 'c', hasMore: false } })
    expect(await engine.syncNow()).toMatchObject({ pull: 'retry', pulled: 0 })
    expect(await db.entities.list('customers')).toEqual([])
    expect(await cursor(db)).toBeUndefined()
  })

  it('the cursor only moves after the page is stored (crash while applying re-reads it)', async () => {
    const db = await openTestDb()
    const server = createContractServer()
    const ids = ['A', 'B'].map((x) => serverCreate(server, x))
    const engine = engineFor(db, server)
    const spy = vi.spyOn(db.entities, 'mutate').mockRejectedValueOnce(new Error('tab killed'))
    expect(await engine.syncNow()).toMatchObject({ status: 'done', pull: 'error' })
    spy.mockRestore()
    expect(await cursor(db)).toBeUndefined()
    clock += 60_000
    expect(await engine.syncNow()).toMatchObject({ pull: 'ok', pulled: 2 })
    expect(await row(db, ids[0])).toBeDefined()
  })
})

describe('pull: interrupted and expired reads never delete on a guess', () => {
  it('a half-finished snapshot keeps its progress but removes nothing until it completes', async () => {
    const db = await openTestDb()
    const server = createContractServer()
    ;['A', 'B', 'C', 'D'].forEach((x) => serverCreate(server, x))
    await putRow(db, 'ghost')
    const real = new HttpTransport()
    let calls = 0
    const flaky: SyncTransport = {
      available: true,
      push: (o, c) => real.push(o, c),
      pull: async (r: PullRequest) => (r.collection === 'customers' && ++calls === 2 ? { kind: 'retryable', code: '503' } : real.pull(r)),
    }
    const { run } = pullOnly(db, server, { limit: 2, transport: flaky })
    expect(await run()).toMatchObject({ status: 'retry' })
    expect((await db.entities.list('customers')).length).toBe(3) // two pulled + ghost
    expect(await row(db, 'ghost')).toBeDefined() // not swept: the snapshot is unfinished
    expect(await cursor(db)).toMatchObject({ snapshot: true })

    expect(await run()).toMatchObject({ status: 'ok' })
    expect(await row(db, 'ghost')).toBeUndefined() // now proven gone
    expect((await db.entities.list('customers')).length).toBe(4)
    expect(await cursor(db)).toMatchObject({ snapshot: false })
  })

  it('a completed snapshot removes only confirmed rows of its own scope, never unsent or newer work', async () => {
    const db = await openTestDb()
    const server = createContractServer()
    serverCreate(server, 'Real')
    await putRow(db, 'ghost')
    await putRow(db, 'otherBranch', { data: { name: 'x', branchId: 'b2' } })
    await putRow(db, 'newer', { serverUpdatedAt: '2099-01-01T00:00:00.000Z' }) // confirmed after the server's settled point
    await putRow(db, 'editedGhost', { syncState: 'local' })
    await putRow(db, 'neverSynced', { syncState: 'local', serverUpdatedAt: undefined })
    await addOp(db, 'editedGhost', 'customer.update')
    await addOp(db, 'neverSynced', 'customer.create')

    const { run } = pullOnly(db, server)
    expect(await run()).toMatchObject({ status: 'ok', conflicts: 1 })
    expect(await row(db, 'ghost')).toBeUndefined()
    for (const keep of ['otherBranch', 'newer', 'neverSynced']) expect(await row(db, keep)).toBeDefined()
    expect(await row(db, 'neverSynced')).toMatchObject({ syncState: 'local' }) // an unsent create is not "deleted on server"
    expect(await row(db, 'editedGhost')).toMatchObject({ syncState: 'conflict', remote: { deleted: true } })
    expect((await db.outbox.get('op-editedGhost-customer.update'))!.status).toBe('pending')
  })

  it('an expired position drops only the position and re-reads; local rows stay until proven gone', async () => {
    const db = await openTestDb()
    const server = createContractServer()
    const [a, b] = ['A', 'B'].map((x) => serverCreate(server, x))
    const { run } = pullOnly(db, server)
    await run()
    server.touch(a, { city: 'Multan' })
    server.tombstoneHorizon = '2099-01-01T00:00:00.000Z'
    server.pulls.length = 0
    expect(await run()).toMatchObject({ status: 'ok' })
    const reqs = server.pulls.filter((p) => p.collection === 'customers')
    expect(reqs.map((r) => r.cursor === null)).toEqual([false, true]) // 410, then from scratch
    expect((await row(db, a))!.data.city).toBe('Multan')
    expect(await row(db, b)).toBeDefined()
    expect((await cursor(db))!.cursor).toBeTruthy()
  })

  it('forbidden: local data is kept, nothing is retried in a loop', async () => {
    const db = await openTestDb()
    const server = createContractServer({ permissions: [] })
    await putRow(db, 'mine')
    const engine = engineFor(db, server)
    expect(await engine.syncNow()).toMatchObject({ status: 'done', pull: 'ok', pulled: 0 })
    const first = server.pulls.length
    await engine.syncNow()
    expect(server.pulls.length).toBe(first) // not asked again
    expect(await row(db, 'mine')).toBeDefined()
  })

  it('401 stops the pull, asks for sign-in, and leaves the position alone', async () => {
    const db = await openTestDb()
    const server = createContractServer()
    serverCreate(server, 'A')
    const onAuthRequired = vi.fn()
    const engine = engineFor(db, server, { onAuthRequired })
    server.pullFaults.push({ status: 401 })
    expect(await engine.syncNow()).toMatchObject({ pull: 'auth' })
    expect(onAuthRequired).toHaveBeenCalled()
    expect(await cursor(db)).toBeUndefined()
  })

  it('a failed pull backs off, keeps its position, and resumes later', async () => {
    const db = await openTestDb()
    const server = createContractServer()
    const id = serverCreate(server, 'A')
    const engine = engineFor(db, server)
    await engine.syncNow()
    server.touch(id, { city: 'Multan' })
    server.pullFaults.push({ status: 503 })
    expect(await engine.syncNow()).toMatchObject({ pull: 'retry' })
    const saved = await cursor(db)
    const calls = server.pulls.length
    expect(await engine.syncNow()).toMatchObject({ pull: 'skipped' }) // inside the backoff window
    expect(server.pulls.length).toBe(calls)
    clock += 10 * 60_000
    expect(await engine.syncNow()).toMatchObject({ pull: 'ok', pulled: 1 })
    expect((await cursor(db))!.cursor).not.toBe(saved!.cursor)
  })

  it('a transport that cannot pull is skipped without blocking sync', async () => {
    const db = await openTestDb()
    const real = new HttpTransport()
    const engine = engineFor(db, createContractServer(), { transport: { available: true, push: (o, c) => real.push(o, c) } })
    expect(await engine.syncNow()).toMatchObject({ status: 'done', pull: 'unsupported' })
  })

  it('does not drop a just-confirmed row that is still inside the server\'s settle window', async () => {
    const db = await openTestDb()
    const server = createContractServer()
    const c = await createCustomer(db, scope, input)
    const engine = engineFor(db, server, { transport: (() => { const t = new HttpTransport(); return { available: true, push: (o, x) => t.push(o, x) } })() })
    await engine.syncNow() // push only
    const stamp = server.customers.get(c.id)!.updatedAt
    server.now = () => Date.parse(stamp) + 500 // the row is newer than now - 2s
    const { run } = pullOnly(db, server)
    expect(await run()).toMatchObject({ status: 'ok' })
    expect(await row(db, c.id)).toMatchObject({ syncState: 'server' }) // excluded from the feed, but not swept
  })
})

describe('pull: conflicts keep the user\'s work', () => {
  async function confirmedCustomer(db: UserDb, server: ContractServer) {
    const c = await createCustomer(db, scope, input)
    await engineFor(db, server).syncNow()
    return c.id
  }

  it('a differing newer version is stored beside the unsent edit; nothing is overwritten, nothing is sent', async () => {
    const db = await openTestDb()
    const server = createContractServer()
    const id = await confirmedCustomer(db, server)
    await updateCustomer(db, scope, id, { city: 'Mine' })
    const [op] = await db.outbox.list('pending')
    const token = (op.expect as { updatedAt: string }).updatedAt
    server.touch(id, { city: 'Theirs', phone: '0300-9999999' })

    const { run } = pullOnly(db, server)
    expect(await run()).toMatchObject({ status: 'ok', conflicts: 1 })
    const r = (await row(db, id))!
    expect(r).toMatchObject({ syncState: 'conflict', data: { city: 'Mine' }, remote: { deleted: false, data: { city: 'Theirs', phone: '0300-9999999' } } })
    expect(await db.outbox.get(op.opId)).toMatchObject({ status: 'pending', expect: { updatedAt: token } }) // untouched, token not advanced
    expect((await db.syncLog.recent()).some((l) => l.kind === 'conflict')).toBe(true)

    // while in conflict the engine holds the op instead of sending it
    const engine = engineFor(db, server)
    const applied = server.applied.length
    await engine.syncNow()
    expect(server.applied.length).toBe(applied)
    expect((await db.outbox.get(op.opId))!.status).toBe('pending')
    expect(await db.entities.conflictKeys()).toEqual(new Set([`customers|${id}`]))
  })

  it('"keep mine" re-bases and sends only the user\'s own fields, so their other edits survive', async () => {
    const db = await openTestDb()
    const server = createContractServer()
    const id = await confirmedCustomer(db, server)
    await updateCustomer(db, scope, id, { city: 'Mine' })
    server.touch(id, { city: 'Theirs', phone: '0300-9999999' })
    await pullOnly(db, server).run()

    const engine = engineFor(db, server)
    await engine.keepMine('customers', id)
    await vi.waitFor(async () => expect((await row(db, id))!.syncState).toBe('server'))
    expect(server.customers.get(id)).toMatchObject({ city: 'Mine', phone: '0300-9999999' })
    expect((await row(db, id))!.remote).toBeUndefined()
    expect(await db.entities.conflictKeys()).toEqual(new Set())
  })

  it('"take theirs" needs confirmation, discards the unsent changes (logged) and adopts the server version', async () => {
    const db = await openTestDb()
    const server = createContractServer()
    const id = await confirmedCustomer(db, server)
    await updateCustomer(db, scope, id, { city: 'Mine' })
    server.touch(id, { city: 'Theirs' })
    await pullOnly(db, server).run()
    const engine = engineFor(db, server)

    await expect(engine.takeTheirs('customers', id, { confirmed: false })).rejects.toThrow(/confirmation/)
    expect((await row(db, id))!.syncState).toBe('conflict')
    await engine.takeTheirs('customers', id, { confirmed: true })
    expect(await row(db, id)).toMatchObject({ syncState: 'server', data: { city: 'Theirs' } })
    expect((await row(db, id))!.remote).toBeUndefined()
    expect(await db.outbox.counts()).toMatchObject({ pending: 0 })
    expect((await db.syncLog.recent()).some((l) => /took server version/.test(l.message))).toBe(true)
  })

  it('a record deleted on the server: keep-mine is refused, take-theirs hides it', async () => {
    const db = await openTestDb()
    const server = createContractServer()
    const id = await confirmedCustomer(db, server)
    await updateCustomer(db, scope, id, { city: 'Mine' })
    server.remove(id)
    await pullOnly(db, server).run()
    expect(await row(db, id)).toMatchObject({ syncState: 'conflict', remote: { deleted: true } })
    const engine = engineFor(db, server)
    await expect(engine.keepMine('customers', id)).rejects.toBeInstanceOf(ConflictResolutionError)
    await engine.takeTheirs('customers', id, { confirmed: true })
    expect(await row(db, id)).toMatchObject({ deleted: true, syncState: 'server' })
    expect(await listCustomers(db)).toEqual([])
  })

  it('a later server version replaces "theirs"; the same version again is ignored', async () => {
    const db = await openTestDb()
    const server = createContractServer()
    const id = await confirmedCustomer(db, server)
    await updateCustomer(db, scope, id, { city: 'Mine' })
    server.touch(id, { city: 'T1' })
    const { run } = pullOnly(db, server)
    await run()
    expect(await run()).toMatchObject({ conflicts: 0 })
    server.touch(id, { city: 'T2' })
    expect(await run()).toMatchObject({ conflicts: 1 })
    expect((await row(db, id))!.remote!.data.city).toBe('T2')
  })

  it('an unconfirmed create is never mistaken for a conflict when the server already has it (lost ack)', async () => {
    const db = await openTestDb()
    const server = createContractServer()
    const c = await createCustomer(db, scope, input)
    // the server applied the create but we never heard back
    const [op] = await db.outbox.list()
    server.handle({ headers: hdr(op.opId), body: JSON.parse(JSON.stringify(toWire(op))) })
    const { run } = pullOnly(db, server)
    expect(await run()).toMatchObject({ status: 'ok', conflicts: 0, pulled: 0 })
    expect(await row(db, c.id)).toMatchObject({ syncState: 'local' })
    // the resend is answered "duplicate" and the row becomes confirmed
    await engineFor(db, server).syncNow()
    expect(await row(db, c.id)).toMatchObject({ syncState: 'server' })
    expect(server.applied.filter((x) => x === op.opId)).toHaveLength(1)
  })

  it('heals a row left in "needs refresh" after a discard', async () => {
    const db = await openTestDb()
    const server = createContractServer()
    const id = await confirmedCustomer(db, server)
    server.touch(id, { city: 'Newer' })
    await db.entities.mutate('customers', id, (r) => ({ ...r!, syncState: 'conflict' })) // as left by an older discard
    await pullOnly(db, server).run()
    expect(await row(db, id)).toMatchObject({ syncState: 'server', data: { city: 'Newer' } })
  })

  it('an edit made while the page was in flight is kept, not overwritten', async () => {
    const db = await openTestDb()
    const server = createContractServer()
    const id = await confirmedCustomer(db, server)
    server.touch(id, { city: 'Theirs' })
    const real = new HttpTransport()
    const racing: SyncTransport = {
      available: true,
      push: (o, c) => real.push(o, c),
      pull: async (r) => {
        const out = await real.pull(r)
        if (r.collection === 'customers') await updateCustomer(db, scope, id, { name: 'Edited meanwhile' }) // user edits before the page is applied
        return out
      },
    }
    await pullOnly(db, server, { transport: racing }).run()
    expect(await row(db, id)).toMatchObject({ syncState: 'conflict', data: { name: 'Edited meanwhile' } })
    expect((await db.outbox.list('pending')).length).toBe(1)
  })

  it('a push refused as a conflict also stores the server version for the user to review', async () => {
    const db = await openTestDb()
    const server = createContractServer()
    const id = await confirmedCustomer(db, server)
    server.touch(id, { city: 'Theirs' }) // another device, not yet pulled
    await updateCustomer(db, scope, id, { city: 'Mine' })
    const r = await engineFor(db, server, { transport: (() => { const t = new HttpTransport(); return { available: true, push: (o, x) => t.push(o, x) } })() }).syncNow()
    expect(r).toMatchObject({ rejected: 1 })
    expect(await row(db, id)).toMatchObject({ syncState: 'conflict', remote: { data: { city: 'Theirs' } } })
  })
})

describe('pull: derived balances', () => {
  it('writes read-only balances onto rows without touching sync state, and never queues anything', async () => {
    const db = await openTestDb()
    const server = createContractServer()
    const a = serverCreate(server, 'A')
    const b = serverCreate(server, 'B')
    server.balances.set(a, 1500)
    const engine = engineFor(db, server)
    await engine.syncNow()
    expect(await row(db, a)).toMatchObject({ syncState: 'server', data: { outstandingBalance: 1500 } })
    expect((await row(db, b))!.data.outstandingBalance).toBeUndefined()
    expect(await db.outbox.counts()).toMatchObject({ pending: 0 })

    // a pending local edit keeps its state; the balance still updates
    await updateCustomer(db, scope, a, { city: 'Mine' })
    server.balances.set(a, 900)
    clock += 120_000
    await pullOnly(db, server).run()
    expect(await row(db, a)).toMatchObject({ syncState: 'local', data: { city: 'Mine', outstandingBalance: 900 } })
  })

  it('a pulled customer update does not wipe the balance', async () => {
    const db = await openTestDb()
    const server = createContractServer()
    const a = serverCreate(server, 'A')
    server.balances.set(a, 700)
    const { run } = pullOnly(db, server)
    await run()
    server.touch(a, { city: 'Multan' })
    await run()
    expect(await row(db, a)).toMatchObject({ data: { city: 'Multan', outstandingBalance: 700 } })
  })

  it('does not rewrite rows whose balance has not changed', async () => {
    const db = await openTestDb()
    const server = createContractServer()
    const a = serverCreate(server, 'A')
    server.balances.set(a, 700)
    const { run } = pullOnly(db, server)
    await run()
    const rev = (await db.dexie.table('entities').get(['customers', a]))!.rev
    await run()
    expect((await db.dexie.table('entities').get(['customers', a]))!.rev).toBe(rev)
  })
})

describe('pull: scope and isolation', () => {
  it('keeps a separate position per branch scope', async () => {
    const db = await openTestDb()
    const server = createContractServer()
    serverCreate(server, 'A')
    await pullOnly(db, server, { scope: 'b1' }).run()
    expect(await cursor(db, 'customers|b1')).toBeDefined()
    expect(await cursor(db, 'customers|b2')).toBeUndefined()
    server.pulls.length = 0
    await pullOnly(db, server, { scope: 'b2' }).run()
    expect(server.pulls.find((p) => p.collection === 'customers')!.cursor).toBeNull() // b2 starts from scratch
  })

  it('pulling into one account never touches another account\'s database', async () => {
    const d1 = await openTestDb('u1', 't1')
    const d2 = await openTestDb('u2', 't1')
    const server = createContractServer()
    serverCreate(server, 'A')
    await pullOnly(d1, server).run()
    expect((await d1.entities.list('customers')).length).toBe(1)
    expect(await d2.entities.list('customers')).toEqual([])
    expect(await d2.cursors.get('customers|b1')).toBeUndefined()
  })
})

describe('pull + customers screen data', () => {
  it('hides other branches\' customers from the list without deleting them', async () => {
    const db = await openTestDb()
    await putRow(db, 'mineB1', { data: { name: 'One', branchId: 'b1', address: 'a', territory: 't', city: 'c' } })
    await putRow(db, 'otherB2', { data: { name: 'Two', branchId: 'b2', address: 'a', territory: 't', city: 'c' } })
    expect((await listCustomers(db, '', 'b1')).map((c) => c.name)).toEqual(['One'])
    expect((await listCustomers(db, '', 'all')).map((c) => c.name)).toEqual(['One', 'Two'])
    await deleteCustomer(db, scope, 'mineB1')
    expect(await row(db, 'otherB2')).toBeDefined()
  })
})
