import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OutboxOp, UserDb } from '@/db'
import { FakeServer } from '@/test/fake-server'
import { makeOp, openTestDb, resetDatabases } from '@/test/db'
import { aliasPatch, registerIdRefs } from './alias'
import { backoffDelay } from './backoff'
import { OpInFlightError, OpNotEditableError, SyncEngine, type EngineOptions } from './engine'
import { objectId, newOp, uuidv7 } from './ids'
import { nextWake, planOps } from './order'
import { assertTransition, canTransition, IllegalTransitionError } from './transitions'

afterEach(resetDatabases)

let clock = 1_000_000
const status = vi.fn()

function make(db: UserDb, server: FakeServer, over: Partial<EngineOptions> = {}) {
  return new SyncEngine({
    db,
    account: { tenantId: 't1', userId: 'u1' },
    transport: server,
    now: () => clock,
    isOnline: () => true,
    setStatus: status,
    backoff: { rng: () => 0.5 },
    ...over,
  })
}
const add = (db: UserDb, over: Partial<OutboxOp> = {}) => {
  const op = makeOp(over)
  return db.outbox.add(op).then(() => op)
}
const st = async (db: UserDb, id: string) => (await db.outbox.get(id))!.status

beforeEach(() => {
  clock = 1_000_000
  status.mockClear()
})

describe('ids', () => {
  it('uuidv7 sorts by creation time and objectId is 24 hex and unique', async () => {
    const a = uuidv7()
    await new Promise((r) => setTimeout(r, 2))
    expect(a < uuidv7()).toBe(true)
    const ids = new Set(Array.from({ length: 500 }, objectId))
    expect(ids.size).toBe(500)
    expect([...ids][0]).toMatch(/^[0-9a-f]{24}$/)
  })
  it('newOp builds a pending op with a stable opId', () => {
    const op = newOp({ type: 'customer.create', entity: 'customers', payload: {}, tenantId: 't1', ownerUserId: 'u1', deviceId: 'd' })
    expect(op).toMatchObject({ status: 'pending', attempts: 0, dependsOn: [], opSchemaVersion: 1 })
    expect(op.opId).not.toBe(op.clientId)
  })
})

describe('state machine', () => {
  it('allows only legal moves and keeps applied terminal', () => {
    expect(canTransition('pending', 'inflight')).toBe(true)
    expect(canTransition('inflight', 'applied')).toBe(true)
    expect(canTransition('rejected', 'pending')).toBe(true)
    expect(canTransition('applied', 'pending')).toBe(false)
    expect(canTransition('pending', 'applied')).toBe(false) // never "synced" without being sent
    expect(() => assertTransition('applied', 'inflight')).toThrow(IllegalTransitionError)
  })
})

describe('backoff', () => {
  it('grows exponentially, is capped, and stays within jitter bounds', () => {
    const d = (n: number, rng = 0.5) => backoffDelay(n, { baseMs: 1000, capMs: 10_000, rng: () => rng })
    expect(d(0)).toBe(750)
    expect(d(1)).toBe(1500)
    expect(d(2)).toBe(3000)
    expect(d(20)).toBe(7500) // capped at 10s ceiling, 0.5 jitter
    expect(d(3, 0)).toBe(4000)
    expect(d(3, 0.9999)).toBeLessThan(8000)
  })
})

describe('planning and ordering', () => {
  const meta = (id: string, over: Record<string, unknown> = {}) => ({
    opId: id, type: 't', entity: 'e', clientId: id, tenantId: 't1', ownerUserId: 'u1', status: 'pending' as const,
    createdAt: 1, dependsOn: [] as string[], attempts: 0, ...over,
  })

  it('a child waits for its parent even when the child is older', () => {
    const plan = planOps([meta('child', { createdAt: 1, dependsOn: ['parent'] }), meta('parent', { createdAt: 5 })], 10)
    expect(plan.runnable.map((o) => o.opId)).toEqual(['parent'])
  })
  it('handles a diamond', () => {
    const ops = [meta('a'), meta('b', { dependsOn: ['a'], createdAt: 2 }), meta('c', { dependsOn: ['a'], createdAt: 3 }), meta('d', { dependsOn: ['b', 'c'], createdAt: 4 })]
    expect(planOps(ops, 10).runnable.map((o) => o.opId)).toEqual(['a'])
    const done = ops.map((o) => (o.opId === 'a' ? { ...o, status: 'applied' as const } : o))
    expect(planOps(done, 10).runnable.map((o) => o.opId)).toEqual(['b', 'c'])
  })
  it('blocks children of a rejected parent, transitively, and unblocks when it is fixed', () => {
    const ops = [meta('p', { status: 'rejected' }), meta('c', { dependsOn: ['p'], createdAt: 2 }), meta('g', { dependsOn: ['c'], createdAt: 3 })]
    expect(planOps(ops, 10).toBlock.map((b) => b.opId)).toEqual(['c', 'g'])
    const blocked = [meta('p'), meta('c', { dependsOn: ['p'], status: 'blocked' })]
    expect(planOps(blocked, 10).toUnblock).toEqual(['c'])
  })
  it('detects cycles and missing dependencies instead of hanging', () => {
    const cyc = planOps([meta('x', { dependsOn: ['y'] }), meta('y', { dependsOn: ['x'], createdAt: 2 })], 10)
    expect(cyc.toBlock.map((b) => b.reason)).toEqual(['dependency_cycle', 'dependency_cycle'])
    expect(planOps([meta('x', { dependsOn: ['x'] })], 10).toBlock[0].reason).toBe('dependency_cycle')
    expect(planOps([meta('z', { dependsOn: ['gone'] })], 10).toBlock[0].reason).toBe('dependency_missing')
  })
  it('serialises ops on the same entity id and honours retry times', () => {
    const ops = [meta('1', { clientId: 'k', createdAt: 1 }), meta('2', { clientId: 'k', createdAt: 2 })]
    expect(planOps(ops, 10).runnable.map((o) => o.opId)).toEqual(['1'])
    const retry = [meta('r', { status: 'failed_retryable', nextAttemptAt: 50 })]
    expect(planOps(retry, 10).runnable).toEqual([])
    expect(planOps(retry, 50).runnable).toHaveLength(1)
    expect(nextWake(retry)).toBe(50)
  })
})

describe('id alias rewriting', () => {
  it('rewrites matching values only, and is idempotent', () => {
    const op = makeOp({ clientId: 'other', payload: { customerId: 'tmp-1', note: 'tmp-1x', lines: [{ ref: 'tmp-1' }] } })
    const patch = aliasPatch(op, 'tmp-1', 'srv-9')!
    expect(patch.payload).toEqual({ customerId: 'srv-9', note: 'tmp-1x', lines: [{ ref: 'srv-9' }] })
    expect(aliasPatch({ ...op, ...patch }, 'tmp-1', 'srv-9')).toBeNull()
    expect(aliasPatch(makeOp({ payload: { a: 1 } }), 'tmp-1', 'srv-9')).toBeNull()
  })
  it('honours declared id paths', () => {
    registerIdRefs('sale.create', ['customerId', 'items[].productId'])
    const op = makeOp({ type: 'sale.create', payload: { customerId: 'tmp', note: 'tmp', items: [{ productId: 'tmp' }, { productId: 'z' }] } })
    expect(aliasPatch(op, 'tmp', 'srv')!.payload).toEqual({ customerId: 'srv', note: 'tmp', items: [{ productId: 'srv' }, { productId: 'z' }] })
  })
})

describe('engine: push, ordering, id mapping', () => {
  it('sends parents before children, maps the server id and rewrites the unsent child', async () => {
    const db = await openTestDb()
    const server = new FakeServer()
    const parent = await add(db, { type: 'customer.create', clientId: 'tmp-c', createdAt: 5 })
    const child = await add(db, { type: 'sale.create', entity: 'sales', clientId: 'tmp-s', dependsOn: [parent.opId], payload: { customerId: 'tmp-c' }, createdAt: 1 })
    await db.entities.put({ collection: 'customers', id: 'tmp-c', data: { name: 'Ali' }, syncState: 'local', localUpdatedAt: 1 })

    const r = await make(db, server).syncNow()
    expect(r).toMatchObject({ status: 'done', applied: 2 })
    expect(server.sentIds).toEqual([parent.opId, child.opId])
    expect(server.sent[1].payload).toEqual({ customerId: 'srv-1' }) // child saw the canonical id
    expect(await db.idmap.get('tmp-c')).toMatchObject({ canonicalId: 'srv-1', entity: 'customers' })
    expect(await db.entities.get('customers', 'tmp-c')).toBeUndefined()
    expect(await db.entities.get('customers', 'srv-1')).toMatchObject({ syncState: 'server', data: { name: 'Ali' } })
    expect(await st(db, parent.opId)).toBe('applied')
    expect(await st(db, child.opId)).toBe('applied')
  })

  it('keeps an entity "local" while later edits to it are still unsent', async () => {
    const db = await openTestDb()
    const server = new FakeServer()
    server.handler = (op) => (op.type === 'customer.update' ? { kind: 'retryable', code: '503' } : undefined)
    await add(db, { type: 'customer.create', clientId: 'tmp', createdAt: 1 })
    await add(db, { type: 'customer.update', clientId: 'tmp', createdAt: 2, payload: { id: 'tmp' } })
    await db.entities.put({ collection: 'customers', id: 'tmp', data: {}, syncState: 'local', localUpdatedAt: 1 })
    await make(db, server).syncNow()
    expect((await db.entities.get('customers', 'srv-1'))!.syncState).toBe('local')
  })

  it('a rejected parent blocks the child without sending it; editing the parent releases both', async () => {
    const db = await openTestDb()
    const server = new FakeServer()
    server.handler = (op, n) => (op.type === 'customer.create' && n === 1 ? { kind: 'rejected', code: 'invalid', message: 'Phone is invalid' } : undefined)
    const parent = await add(db, { type: 'customer.create', createdAt: 1 })
    const child = await add(db, { type: 'sale.create', dependsOn: [parent.opId], createdAt: 2 })
    const engine = make(db, server)
    expect(await engine.syncNow()).toMatchObject({ rejected: 1, applied: 0 })
    expect(server.sentIds).toEqual([parent.opId])
    expect(await st(db, parent.opId)).toBe('rejected')
    expect(await st(db, child.opId)).toBe('blocked')
    expect((await db.outbox.get(parent.opId))!.lastError).toMatchObject({ code: 'invalid' })

    await engine.editOp(parent.opId, { payload: { name: 'Ali', phone: '0300-1111111' } })
    expect(await engine.syncNow()).toMatchObject({ applied: 2 })
    expect(await st(db, child.opId)).toBe('applied')
  })

  it('never sends a cycle', async () => {
    const db = await openTestDb()
    const server = new FakeServer()
    const a = await add(db, { dependsOn: ['b'], opId: 'a' })
    await add(db, { dependsOn: [a.opId], opId: 'b' })
    expect(await make(db, server).syncNow()).toMatchObject({ status: 'done', applied: 0 })
    expect(server.sent).toHaveLength(0)
    expect(await st(db, 'a')).toBe('blocked')
  })
})

describe('engine: duplicates', () => {
  it('a resent op is acknowledged by the server as a duplicate and applied once', async () => {
    const db = await openTestDb()
    const server = new FakeServer()
    const op = await add(db, { type: 'customer.create', clientId: 'tmp' })
    server.applied.set(op.opId, { canonicalId: 'srv-existing' }) // the server already has it
    await make(db, server).syncNow()
    expect(await st(db, op.opId)).toBe('applied')
    expect(await db.idmap.get('tmp')).toMatchObject({ canonicalId: 'srv-existing' })
    expect(server.applied.size).toBe(1)
  })
  it('rejects adding the same opId twice', async () => {
    const db = await openTestDb()
    const op = await add(db)
    await expect(db.outbox.add(op)).rejects.toThrow(/already exists/)
  })
  it('a second pass does not resend applied ops', async () => {
    const db = await openTestDb()
    const server = new FakeServer()
    await add(db)
    const engine = make(db, server)
    await engine.syncNow()
    await engine.syncNow()
    expect(server.sent).toHaveLength(1)
  })
})

describe('engine: interruption and restart recovery', () => {
  it('an op left inflight by a crash is resent, never assumed synced', async () => {
    const db = await openTestDb()
    const server = new FakeServer()
    const op = await add(db, { status: 'inflight' })
    expect(await st(db, op.opId)).toBe('inflight')
    await make(db, server).syncNow()
    expect(server.sentIds).toEqual([op.opId])
    expect(await st(db, op.opId)).toBe('applied')
  })

  it('crash after the server applied but before the local ack: resend yields duplicate, applied once', async () => {
    const db = await openTestDb()
    const server = new FakeServer()
    const op = await add(db, { type: 'customer.create', clientId: 'tmp' })
    // first engine: server applies, but the process "dies" while recording the ack
    const dying = make(db, server)
    const spy = vi.spyOn(db.idmap, 'put').mockRejectedValueOnce(new Error('tab killed'))
    expect(await dying.syncNow()).toMatchObject({ status: 'error' })
    spy.mockRestore()
    expect(server.applied.has(op.opId)).toBe(true)
    expect(await st(db, op.opId)).not.toBe('applied') // not marked synced without the local ack

    clock += 120_000 // lease from the dead engine has long expired
    const reborn = make(db, server)
    await reborn.syncNow()
    expect(await st(db, op.opId)).toBe('applied')
    expect(server.applied.size).toBe(1)
    expect(await db.idmap.get('tmp')).toMatchObject({ canonicalId: 'srv-1' })
  })

  it('a hung request times out into a retry instead of freezing sync or losing the op', async () => {
    const db = await openTestDb()
    const server = new FakeServer()
    server.handler = () => new Promise(() => {}) // never answers
    const op = await add(db)
    const engine = make(db, server, { requestTimeoutMs: 20 })
    expect(await engine.syncNow()).toMatchObject({ status: 'network', retried: 1 })
    const row = (await db.outbox.get(op.opId))!
    expect(row.status).toBe('failed_retryable')
    expect(row.attempts).toBe(1)
  })

  it('state survives closing and reopening the database', async () => {
    let db = await openTestDb()
    const op = await add(db, { status: 'inflight' })
    db.close()
    db = await openTestDb()
    expect(await st(db, op.opId)).toBe('inflight')
    const server = new FakeServer()
    await make(db, server).syncNow()
    expect(await st(db, op.opId)).toBe('applied')
  })

  it('an exception while sending leaves the op retryable, not lost', async () => {
    const db = await openTestDb()
    const server = new FakeServer()
    server.handler = () => {
      throw new Error('socket hang up')
    }
    const op = await add(db)
    await make(db, server).syncNow()
    expect(await st(db, op.opId)).toBe('failed_retryable')
  })
})

describe('engine: retries and gating', () => {
  it('backs off, honours Retry-After, and retries once due', async () => {
    const db = await openTestDb()
    const server = new FakeServer()
    let fail = 2
    server.handler = () => (fail-- > 0 ? { kind: 'retryable', code: '503' } : undefined)
    const op = await add(db)
    const engine = make(db, server)
    await engine.syncNow()
    let row = (await db.outbox.get(op.opId))!
    expect(row).toMatchObject({ status: 'failed_retryable', attempts: 1 })
    expect(row.nextAttemptAt).toBe(clock + backoffDelay(1, { rng: () => 0.5 }))
    await engine.syncNow() // not due yet
    expect(server.sent).toHaveLength(1)
    clock = row.nextAttemptAt!
    await engine.syncNow()
    row = (await db.outbox.get(op.opId))!
    expect(row.attempts).toBe(2)
    clock = row.nextAttemptAt!
    await engine.syncNow()
    expect(await st(db, op.opId)).toBe('applied')
  })
  it('retryAfterMs from the server wins over the computed delay', async () => {
    const db = await openTestDb()
    const server = new FakeServer()
    server.handler = () => ({ kind: 'retryable', code: '429', retryAfterMs: 90_000 })
    const op = await add(db)
    await make(db, server).syncNow()
    expect((await db.outbox.get(op.opId))!.nextAttemptAt).toBe(clock + 90_000)
  })
  it('offline does not burn attempts and keeps the op pending', async () => {
    const db = await openTestDb()
    const server = new FakeServer()
    const op = await add(db)
    expect(await make(db, server, { isOnline: () => false }).syncNow()).toMatchObject({ status: 'offline' })
    let online = true
    server.handler = () => {
      online = false
      return { kind: 'retryable', code: 'network', network: true }
    }
    expect(await make(db, server, { isOnline: () => online }).syncNow()).toMatchObject({ status: 'offline' })
    expect(await db.outbox.get(op.opId)).toMatchObject({ status: 'pending', attempts: 0 })
  })
  it('waits without touching anything when there is no transport, no auth, or L2 is sealed', async () => {
    const db = await openTestDb()
    const op = await add(db)
    const server = new FakeServer()
    expect(await make(db, Object.assign(new FakeServer(), { available: false })).syncNow()).toMatchObject({ status: 'no_transport' })
    expect(await make(db, server, { hasAuth: () => false }).syncNow()).toMatchObject({ status: 'no_auth' })
    await db.enableProtection('1234')
    db.protector.lock()
    expect(await make(db, server).syncNow()).toMatchObject({ status: 'sealed' })
    expect(server.sent).toHaveLength(0)
    expect(await db.outbox.counts()).toMatchObject({ pending: 1 })
    expect(op.opId).toBeTruthy()
  })
  it('a 401 pauses the pass, keeps the op and asks for sign-in', async () => {
    const db = await openTestDb()
    const server = new FakeServer()
    server.handler = () => ({ kind: 'auth' })
    const onAuthRequired = vi.fn()
    const op = await add(db)
    await add(db)
    expect(await make(db, server, { onAuthRequired }).syncNow()).toMatchObject({ status: 'auth' })
    expect(onAuthRequired).toHaveBeenCalledOnce()
    expect(server.sent).toHaveLength(1)
    expect(await db.outbox.get(op.opId)).toMatchObject({ status: 'pending', attempts: 0 })
  })
})

describe('engine: concurrency', () => {
  it('parallel syncNow calls share one pass', async () => {
    const db = await openTestDb()
    const server = new FakeServer()
    for (let i = 0; i < 3; i++) await add(db)
    const engine = make(db, server)
    const results = await Promise.all(Array.from({ length: 6 }, () => engine.syncNow()))
    expect(new Set(results).size).toBe(1)
    expect(server.sent).toHaveLength(3)
  })
  it('two engines on one database: only one sends at a time, nothing is double-sent', async () => {
    const db = await openTestDb()
    const server = new FakeServer()
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    server.handler = async (_op, n) => {
      if (n === 1) await gate
      return undefined as never
    }
    for (let i = 0; i < 2; i++) await add(db)
    const a = make(db, server)
    const b = make(db, server)
    const pa = a.syncNow()
    await vi.waitFor(() => expect(server.sent).toHaveLength(1))
    expect(await b.syncNow()).toMatchObject({ status: 'locked' })
    release()
    expect(await pa).toMatchObject({ applied: 2 })
    expect(new Set(server.sentIds).size).toBe(server.sentIds.length)
  })
  it('a stopped engine finishes the current op and leaves the rest pending', async () => {
    const db = await openTestDb()
    const server = new FakeServer()
    await add(db)
    await add(db)
    const engine = make(db, server)
    server.handler = () => {
      engine.stop()
      return undefined
    }
    engine.start()
    await vi.waitFor(async () => expect((await db.outbox.counts()).applied).toBe(1))
    expect((await db.outbox.counts()).pending).toBe(1)
  })
})

describe('isolation', () => {
  it('never sends or alters another account\'s ops', async () => {
    const db = await openTestDb('u1', 't1')
    const server = new FakeServer()
    const mine = await add(db)
    const foreign = await add(db, { ownerUserId: 'u2' })
    const otherTenant = await add(db, { tenantId: 't2' })
    await make(db, server).syncNow()
    expect(server.sentIds).toEqual([mine.opId])
    expect(await st(db, foreign.opId)).toBe('pending')
    expect(await st(db, otherTenant.opId)).toBe('pending')
  })
  it('separate accounts have separate queues and id maps', async () => {
    const d1 = await openTestDb('u1', 't1')
    const d2 = await openTestDb('u2', 't1')
    const s1 = new FakeServer()
    const s2 = new FakeServer()
    await add(d1, { clientId: 'tmp' })
    await add(d2, { clientId: 'tmp', ownerUserId: 'u2' })
    await make(d1, s1).syncNow()
    expect(s2.sent).toHaveLength(0)
    expect(await d1.idmap.get('tmp')).toBeDefined()
    expect(await d2.idmap.get('tmp')).toBeUndefined()
    expect(await d2.outbox.counts()).toMatchObject({ pending: 1 })
  })
})

describe('editing, retrying and discarding unsent ops', () => {
  it('edits a pending op, resets its error state, and logs it', async () => {
    const db = await openTestDb()
    const server = new FakeServer()
    const op = await add(db, { status: 'rejected', attempts: 3, lastError: { code: 'x', message: 'bad', at: 1 } })
    const engine = make(db, server)
    const edited = await engine.editOp(op.opId, { payload: { name: 'Fixed' } })
    expect(edited).toMatchObject({ status: 'pending', attempts: 0, payload: { name: 'Fixed' }, opId: op.opId, createdAt: op.createdAt })
    expect(edited.lastError).toBeUndefined()
    expect((await db.syncLog.recent()).some((l) => l.opId === op.opId && /Edited/.test(l.message))).toBe(true)
    await engine.syncNow()
    expect(server.sent[0].payload).toEqual({ name: 'Fixed' })
  })
  it('refuses to edit an op that is being sent or already confirmed', async () => {
    const db = await openTestDb()
    const engine = make(db, new FakeServer())
    const sending = await add(db, { status: 'inflight' })
    const done = await add(db, { status: 'applied' })
    await expect(engine.editOp(sending.opId, { payload: {} })).rejects.toBeInstanceOf(OpInFlightError)
    await expect(engine.editOp(done.opId, { payload: {} })).rejects.toBeInstanceOf(OpNotEditableError)
    expect((await db.outbox.get(sending.opId))!.payload).toEqual(sending.payload)
  })
  it('runs the optional local-entity hook after an edit', async () => {
    const db = await openTestDb()
    const applyEdit = vi.fn()
    const op = await add(db)
    await make(db, new FakeServer(), { applyEdit }).editOp(op.opId, { payload: { a: 1 } })
    expect(applyEdit).toHaveBeenCalledWith(expect.objectContaining({ opId: op.opId, payload: { a: 1 } }))
  })
  it('retryOp clears backoff; discard needs explicit confirmation, is logged, and blocks dependents instead of deleting them', async () => {
    const db = await openTestDb()
    const server = new FakeServer()
    const engine = make(db, server)
    const parent = await add(db, { status: 'failed_retryable', attempts: 5, nextAttemptAt: clock + 999_999, createdAt: 1 })
    const child = await add(db, { dependsOn: [parent.opId], createdAt: 2 })
    await engine.retryOp(parent.opId)
    expect(await db.outbox.get(parent.opId)).toMatchObject({ status: 'pending', attempts: 0 })

    await expect(engine.discardOp(parent.opId, { confirmed: false })).rejects.toThrow(/confirmation/)
    expect(await db.outbox.get(parent.opId)).toBeDefined()
    await engine.discardOp(parent.opId, { confirmed: true })
    expect(await db.outbox.get(parent.opId)).toBeUndefined()
    expect((await db.syncLog.recent()).some((l) => /Discarded by user/.test(l.message) && l.opId === parent.opId)).toBe(true)

    await engine.syncNow()
    expect(server.sent).toHaveLength(0)
    expect(await db.outbox.get(child.opId)).toMatchObject({ status: 'blocked' })
  })
  it('discard refuses applied and inflight ops', async () => {
    const db = await openTestDb()
    const engine = make(db, new FakeServer())
    const a = await add(db, { status: 'applied' })
    const b = await add(db, { status: 'inflight' })
    await expect(engine.discardOp(a.opId, { confirmed: true })).rejects.toBeInstanceOf(OpNotEditableError)
    await expect(engine.discardOp(b.opId, { confirmed: true })).rejects.toBeInstanceOf(OpInFlightError)
  })
  it('the engine itself never deletes ops, whatever happens to them', async () => {
    const db = await openTestDb()
    const server = new FakeServer()
    let n = 0
    server.handler = () => ([{ kind: 'rejected', code: 'x', message: 'no' }, { kind: 'retryable', code: 'y' }, undefined][n++ % 3] as never)
    for (let i = 0; i < 3; i++) await add(db)
    await make(db, server).syncNow()
    expect(Object.values(await db.outbox.counts()).reduce((a, b) => a + b, 0)).toBe(3)
  })
})

describe('status reporting', () => {
  it('reports syncing and lastSyncedAt through the status hook', async () => {
    const db = await openTestDb()
    await add(db)
    await make(db, new FakeServer()).syncNow()
    expect(status).toHaveBeenCalledWith({ syncing: true })
    expect(status).toHaveBeenLastCalledWith({ syncing: false, lastSyncedAt: clock })
  })
})
