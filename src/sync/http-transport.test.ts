import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeOp } from '@/test/db'
import { createContractServer } from '@/test/contract-server'
import { mockApi } from '@/test/mock-api'
import { HttpTransport, interpret, interpretPull, toWire } from './http-transport'

afterEach(() => vi.unstubAllGlobals())

describe('interpret (contract §3)', () => {
  const rejected = { status: 'rejected', code: 'validation_failed', message: 'Phone is invalid' }
  it.each([
    [200, { status: 'applied', canonicalId: 'x', result: { a: 1 }, serverUpdatedAt: 'T' }, { kind: 'applied', canonicalId: 'x', serverUpdatedAt: 'T' }],
    [200, { status: 'duplicate' }, { kind: 'duplicate' }],
    [422, rejected, { kind: 'rejected', code: 'validation_failed', message: 'Phone is invalid' }],
    [409, { status: 'rejected', code: 'conflict', message: 'm' }, { kind: 'rejected', code: 'conflict' }],
    [403, { status: 'rejected', code: 'forbidden', message: 'm' }, { kind: 'rejected', code: 'forbidden' }],
    [401, undefined, { kind: 'auth' }],
    [429, { status: 'retryable', code: 'rate_limited', retryAfterMs: 30000 }, { kind: 'retryable', retryAfterMs: 30000 }],
    [503, undefined, { kind: 'retryable' }],
    [502, '<html>bad gateway</html>', { kind: 'retryable' }],
  ])('%s %j', (status, body, expected) => {
    expect(interpret(status, body)).toMatchObject(expected)
  })

  it('never treats an unclear answer as final', () => {
    expect(interpret(200, undefined).kind).toBe('retryable') // 2xx without a verdict is NOT applied
    expect(interpret(200, 'OK').kind).toBe('retryable')
    expect(interpret(200, { status: 'maybe' }).kind).toBe('retryable')
    expect(interpret(404, { statusCode: 404, message: 'Cannot POST /sync/ops' }).kind).toBe('retryable') // route not deployed
    expect(interpret(400, { message: ['x'] }).kind).toBe('retryable') // 4xx without a rejected verdict
    expect(interpret(418, { status: 'rejected', code: 'x' }).kind).toBe('retryable') // status outside the rejectable set
    expect(interpret(500, { status: 'rejected', code: 'x', message: 'y' }).kind).toBe('retryable') // 5xx is never final
  })
})

describe('wire format', () => {
  it('omits tenant/user scope and local-only fields', () => {
    const wire = toWire(makeOp({ branchId: 'b1' }))
    expect(wire).not.toHaveProperty('tenantId')
    expect(wire).not.toHaveProperty('ownerUserId')
    for (const k of ['status', 'attempts', 'rev', 'lastError', 'nextAttemptAt']) expect(wire).not.toHaveProperty(k)
    expect(wire).toMatchObject({ opSchemaVersion: 1, branchId: 'b1' })
  })
})

describe('HttpTransport', () => {
  const signal = new AbortController().signal
  const customer = { name: 'Ali Traders', address: 'Main Rd', territory: 'North', city: 'Lahore' }
  const op = () => makeOp({ type: 'customer.create', clientId: 'cid-1', payload: customer })

  it('sends the idempotency key and contract version and returns applied', async () => {
    const server = createContractServer()
    const api = mockApi(server.routes())
    const o = op()
    const out = await new HttpTransport().push(o, { signal })
    expect(out).toMatchObject({ kind: 'applied', serverUpdatedAt: expect.any(String) })
    const req = api.last('POST /sync/ops')!
    expect(req.headers.get('Idempotency-Key')).toBe(o.opId)
    expect(req.headers.get('X-Sync-Contract')).toBe('1')
    expect((req.body as { opId: string }).opId).toBe(o.opId)
  })

  it('a resend returns duplicate and the server applies once', async () => {
    const server = createContractServer()
    mockApi(server.routes())
    const o = op()
    const t = new HttpTransport()
    await t.push(o, { signal })
    expect((await t.push(o, { signal })).kind).toBe('duplicate')
    expect(server.applied).toEqual([o.opId])
  })

  it('maps network failure, 401, Retry-After header and server rejections', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    expect(await new HttpTransport().push(op(), { signal })).toMatchObject({ kind: 'retryable', network: true })
    mockApi({ 'POST /sync/ops': { status: 401 } })
    expect((await new HttpTransport().push(op(), { signal })).kind).toBe('auth')
    mockApi({ 'POST /sync/ops': { status: 503, headers: { 'Retry-After': '12' } } })
    expect(await new HttpTransport().push(op(), { signal })).toMatchObject({ kind: 'retryable', retryAfterMs: 12000 })
    mockApi(createContractServer().routes())
    expect(await new HttpTransport().push(makeOp({ type: 'customer.create', payload: { name: 'A' } }), { signal })).toMatchObject({
      kind: 'rejected',
      code: 'validation_failed',
    })
  })
})

describe('contract server reference behaviour (§4)', () => {
  const body = (over = {}) => ({ opId: 'op-1', type: 'customer.create', entity: 'customers', clientId: 'c1', payload: { name: 'Ali', address: 'a', territory: 't', city: 'c' }, opSchemaVersion: 1, ...over })
  const h = (key: string) => new Headers({ 'Idempotency-Key': key, 'X-Sync-Contract': '1' })

  it('same opId with different content is refused, not guessed', () => {
    const s = createContractServer()
    expect(s.handle({ body: body(), headers: h('op-1') }).body).toMatchObject({ status: 'applied' })
    const reuse = s.handle({ body: body({ payload: { name: 'Other', address: 'a', territory: 't', city: 'c' } }), headers: h('op-1') })
    expect(reuse.body).toMatchObject({ status: 'rejected', code: 'opid_reuse' })
  })
  it('stores rejections so a resend gets the same refusal, and refuses mismatched keys and versions', () => {
    const s = createContractServer({ permissions: [] })
    const first = s.handle({ body: body(), headers: h('op-1') })
    expect(first.body).toMatchObject({ code: 'forbidden' })
    expect(s.handle({ body: body(), headers: h('op-1') })).toEqual(first)
    expect(s.handle({ body: body({ opId: 'op-2' }), headers: h('other') }).status).toBe(400)
    expect(s.handle({ body: body({ opId: 'op-3' }), headers: new Headers({ 'Idempotency-Key': 'op-3' }) }).status).toBe(400)
    expect(s.handle({ body: body({ opId: 'op-4', opSchemaVersion: 9 }), headers: h('op-4') }).status).toBe(422)
  })
})

describe('interpretPull (pull contract §2)', () => {
  const page = (over: object = {}) => ({ status: 'ok', collection: 'customers', mode: 'delta', items: [], cursor: 'c1', hasMore: false, settledThrough: 'T', ...over })
  it('accepts a well-formed page, including tombstones', () => {
    const out = interpretPull(200, page({ items: [{ id: 'a', updatedAt: 'T1', deleted: false, data: { name: 'x' } }, { id: 'b', updatedAt: 'T2', deleted: true }] }))
    expect(out).toMatchObject({ kind: 'page', mode: 'delta', cursor: 'c1', hasMore: false, settledThrough: 'T' })
    expect((out as { items: unknown[] }).items).toHaveLength(2)
  })
  it('maps the documented errors', () => {
    expect(interpretPull(401, undefined).kind).toBe('auth')
    expect(interpretPull(403, { status: 'rejected', code: 'forbidden' }).kind).toBe('forbidden')
    expect(interpretPull(410, { status: 'rejected', code: 'cursor_expired' }).kind).toBe('cursor_expired')
    expect(interpretPull(400, { status: 'rejected', code: 'bad_cursor' }).kind).toBe('cursor_expired')
    expect(interpretPull(429, { status: 'retryable', retryAfterMs: 5000 })).toMatchObject({ kind: 'retryable', retryAfterMs: 5000 })
    expect(interpretPull(503, undefined).kind).toBe('retryable')
  })
  it('rejects a page as a whole if anything in it is not understood', () => {
    for (const bad of [
      undefined, 'OK', page({ status: 'maybe' }), page({ mode: 'weird' }), page({ cursor: 5 }), page({ hasMore: 'no' }),
      page({ items: 'nope' }), page({ items: [{ id: 'a', updatedAt: 'T' }] }), page({ items: [{ updatedAt: 'T', deleted: true }] }),
    ]) expect(interpretPull(200, bad).kind).toBe('retryable')
    expect(interpretPull(403, { statusCode: 403 }).kind).toBe('retryable') // a bare 403 is not our verdict
    expect(interpretPull(404, { message: 'Cannot GET /sync/pull/customers' }).kind).toBe('retryable')
  })
  it('HttpTransport.pull sends the contract header, cursor and limit and reads Retry-After', async () => {
    const server = createContractServer()
    const api = mockApi(server.routes())
    const t = new HttpTransport()
    const out = await t.pull({ collection: 'customers', cursor: null, limit: 50, signal: new AbortController().signal })
    expect(out).toMatchObject({ kind: 'page', mode: 'snapshot', snapshotComplete: true })
    const req = api.last('GET /sync/pull/customers')!
    expect(req.headers.get('X-Sync-Contract')).toBe('1')
    expect(req.query.get('limit')).toBe('50')
    expect(req.query.has('cursor')).toBe(false)
    mockApi({ 'GET /sync/pull/customers': { status: 503, headers: { 'Retry-After': '7' } } })
    expect(await t.pull({ collection: 'customers', cursor: 'abc', limit: 5, signal: new AbortController().signal })).toMatchObject({ kind: 'retryable', retryAfterMs: 7000 })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    expect(await t.pull({ collection: 'customers', cursor: null, limit: 5, signal: new AbortController().signal })).toMatchObject({ kind: 'retryable', network: true })
  })
})

describe('contract server pull behaviour', () => {
  const create = (s: ReturnType<typeof createContractServer>, id: string) =>
    s.handle({ headers: new Headers({ 'Idempotency-Key': `o-${id}`, 'X-Sync-Contract': '1' }), body: { opId: `o-${id}`, type: 'customer.create', entity: 'customers', clientId: id, opSchemaVersion: 1, payload: { name: `Name ${id}`, address: 'a', territory: 't', city: 'c' } } })
  const pull = (s: ReturnType<typeof createContractServer>, cursor?: string) =>
    s.handlePull('customers', { body: undefined, headers: new Headers({ 'X-Sync-Contract': '1' }), query: new URLSearchParams(cursor ? { cursor, limit: '2' } : { limit: '2' }) }).body as { items: { id: string }[]; cursor: string; hasMore: boolean; mode: string; snapshotComplete: boolean }

  it('pages by keyset without repeats and switches to delta after the snapshot', () => {
    const s = createContractServer()
    ;['a', 'b', 'c'].forEach((x) => create(s, x))
    const p1 = pull(s)
    const p2 = pull(s, p1.cursor)
    expect([...p1.items, ...p2.items].map((i) => i.id)).toEqual(['a', 'b', 'c'])
    expect(p1).toMatchObject({ mode: 'snapshot', hasMore: true, snapshotComplete: false })
    expect(p2).toMatchObject({ mode: 'snapshot', hasMore: false, snapshotComplete: true })
    expect(pull(s, p2.cursor)).toMatchObject({ mode: 'delta', items: [] })
  })
  it('the settle lag hides very recent writes, and bad or expired cursors are refused', () => {
    const s = createContractServer()
    create(s, 'a')
    const stamp = s.customers.get('a')!.updatedAt
    s.now = () => Date.parse(stamp) + 500
    expect(pull(s).items).toEqual([])
    s.now = () => Date.parse(stamp) + 5000
    expect(pull(s).items.map((i) => i.id)).toEqual(['a'])
    expect(s.handlePull('customers', { body: undefined, headers: new Headers({ 'X-Sync-Contract': '1' }), query: new URLSearchParams({ cursor: '%%%' }) }).status).toBe(400)
  })
})
