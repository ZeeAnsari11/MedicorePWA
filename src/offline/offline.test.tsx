import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { authStore } from '@/auth/auth-store'
import { ApiError } from '@/api/client'
import { makeOp, openTestDb, resetDevice, resetDatabases } from '@/test/db'
import { mockApi } from '@/test/mock-api'
import { signInAs } from '@/test/sign-in'
import { cacheKey, readCache, withQuery, writeCache } from './cache'
import { invalidateApi } from './invalidate'
import { ageLabel, useApiQuery } from './query'
import { restReplayTransport, type QueuedPayload } from './replay-transport'
import { OfflineWriteError, performWrite } from './write'

const setOnline = (v: boolean) => {
  Object.defineProperty(navigator, 'onLine', { value: v, configurable: true })
  act(() => void window.dispatchEvent(new Event(v ? 'online' : 'offline')))
}
const signal = new AbortController().signal

beforeEach(async () => {
  await resetDevice()
  setOnline(true)
})
afterEach(async () => {
  vi.unstubAllGlobals()
  setOnline(true)
  await resetDatabases()
})

describe('cache keys and storage', () => {
  it('keys are stable regardless of param order, ignore empty params, and separate branch scopes', () => {
    expect(cacheKey('all', '/sales', { b: 2, a: 1, c: '' })).toBe(cacheKey('all', '/sales', { a: 1, b: 2 }))
    expect(cacheKey('b1', '/sales')).not.toBe(cacheKey('b2', '/sales'))
    expect(withQuery('/sales', { page: 2, q: '', x: undefined })).toBe('/sales?page=2')
    expect(withQuery('/customers')).toBe('/customers')
  })
  it('stores and returns the last good copy per account database', async () => {
    const a = await openTestDb('u1', 't1')
    const b = await openTestDb('u2', 't1')
    await writeCache(a, 'k', { n: 1 }, 111)
    expect(await readCache(a, 'k')).toEqual({ body: { n: 1 }, cachedAt: 111 })
    expect(await readCache(b, 'k')).toBeUndefined()
  })
  it('formats the age of saved data', () => {
    expect(ageLabel(1_000_000, 1_000_000 + 10_000)).toBe('just now')
    expect(ageLabel(0, 5 * 60_000)).toBe('5 min ago')
    expect(ageLabel(0, 3 * 3_600_000)).toBe('3 h ago')
    expect(ageLabel(0, 3 * 86_400_000)).toBe('3 d ago')
  })
})

describe('REST replay transport', () => {
  const op = (request: object, over = {}) => makeOp({ payload: { label: 'x', request }, ...over })
  it('sends the stored request and maps the server id', async () => {
    const api = mockApi({ 'POST /customers': { status: 201, body: { id: 'srv-1', updatedAt: 'T' } } })
    const out = await restReplayTransport.push(op({ method: 'POST', path: '/customers', body: { name: 'Ali' }, idFrom: 'id' }), { signal })
    expect(out).toMatchObject({ kind: 'applied', canonicalId: 'srv-1', serverUpdatedAt: 'T' })
    expect(api.last('POST /customers')!.body).toEqual({ name: 'Ali' })
  })
  it('keeps the server\'s own explanation when it refuses, and never retries those', async () => {
    mockApi({ 'POST /customers': { status: 409, body: { message: 'Another customer already uses this code' } } })
    expect(await restReplayTransport.push(op({ method: 'POST', path: '/customers', body: {} }), { signal })).toMatchObject({
      kind: 'rejected', code: 'http_409', message: 'Another customer already uses this code',
    })
    mockApi({ 'POST /customers': { status: 400, body: { message: ['name too short', 'city missing'] } } })
    expect(await restReplayTransport.push(op({ method: 'POST', path: '/customers', body: {} }), { signal })).toMatchObject({ kind: 'rejected', message: 'name too short; city missing' })
  })
  it('treats uncertainty as retryable and 401 as sign-in needed', async () => {
    mockApi({ 'POST /x': { status: 503, headers: { 'Retry-After': '4' } } })
    expect(await restReplayTransport.push(op({ method: 'POST', path: '/x' }), { signal })).toMatchObject({ kind: 'retryable', retryAfterMs: 4000 })
    mockApi({ 'POST /x': { status: 401 } })
    expect((await restReplayTransport.push(op({ method: 'POST', path: '/x' }), { signal })).kind).toBe('auth')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    expect(await restReplayTransport.push(op({ method: 'POST', path: '/x' }), { signal })).toMatchObject({ kind: 'retryable', network: true })
  })
  it('a delete that finds nothing is done only when the request says so', async () => {
    mockApi({ 'DELETE /customers/c1': { status: 404, body: { message: 'Customer not found' } } })
    expect((await restReplayTransport.push(op({ method: 'DELETE', path: '/customers/c1', missingIsDone: true }), { signal })).kind).toBe('duplicate')
    expect((await restReplayTransport.push(op({ method: 'DELETE', path: '/customers/c1' }), { signal })).kind).toBe('rejected')
  })
  it('a broken queued payload is refused loudly instead of crashing the pass', async () => {
    expect(await restReplayTransport.push(makeOp({ payload: { nope: 1 } }), { signal })).toMatchObject({ kind: 'rejected', code: 'bad_payload' })
  })
  it('sends the branch that was selected when the request was made', async () => {
    await signInAs([])
    const api = mockApi({ 'PATCH /customers/c1': { body: {} } })
    await restReplayTransport.push(op({ method: 'PATCH', path: '/customers/c1', body: {}, branch: 'branch-A' }), { signal })
    expect(api.last('PATCH /customers/c1')!.headers.get('X-Branch-Id')).toBe('branch-A')
  })
})

describe('performWrite', () => {
  const spec = (over = {}) => ({
    label: 'Add customer Ali', type: 'customers.create', entity: 'customers', replaySafe: true,
    request: { method: 'POST' as const, path: '/customers', body: { name: 'Ali', clientOpId: 'op-1' }, idFrom: 'id' }, ...over,
  })
  async function signedIn() {
    await signInAs(['customers:create'])
  }

  it('online: sends the same request the web app would and returns the server data', async () => {
    await signedIn()
    const api = mockApi({ 'POST /customers': { status: 201, body: { id: 'c1' } } })
    expect(await performWrite(spec())).toEqual({ status: 'done', data: { id: 'c1' } })
    expect(api.calls).toHaveLength(1)
    expect(await authStore.db()!.outbox.counts()).toMatchObject({ pending: 0 })
  })
  it('offline: saves the request to the outbox with scope, label and id, and sends nothing', async () => {
    await signedIn()
    const api = mockApi({})
    setOnline(false)
    const r = await performWrite(spec({ clientId: 'local-1' }))
    expect(r).toMatchObject({ status: 'queued', clientId: 'local-1' })
    const [op] = await authStore.db()!.outbox.list()
    expect(op).toMatchObject({ type: 'customers.create', entity: 'customers', clientId: 'local-1', status: 'pending', tenantId: 't1', ownerUserId: 'u1' })
    expect((op.payload as QueuedPayload).request.body).toMatchObject({ clientOpId: 'op-1' })
    expect(api.calls).toHaveLength(0)
  })
  it('connection lost mid-request: a replay-safe write is queued, an unsafe one is reported (never silently retried)', async () => {
    await signedIn()
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('down')))
    expect((await performWrite(spec())).status).toBe('queued')
    await expect(performWrite(spec({ replaySafe: false }))).rejects.toThrow(/Check the list/)
    expect((await authStore.db()!.outbox.counts()).pending).toBe(1)
  })
  it('an unsafe write offline is refused with nothing saved', async () => {
    await signedIn()
    setOnline(false)
    await expect(performWrite(spec({ replaySafe: false }))).rejects.toBeInstanceOf(OfflineWriteError)
    expect(await authStore.db()!.outbox.counts()).toMatchObject({ pending: 0 })
  })
  it('a server refusal is thrown as-is and nothing is queued', async () => {
    await signedIn()
    mockApi({ 'POST /customers': { status: 409, body: { message: 'Another customer already uses this code' } } })
    await expect(performWrite(spec())).rejects.toMatchObject({ status: 409, message: 'Another customer already uses this code' })
    expect(await authStore.db()!.outbox.counts()).toMatchObject({ pending: 0 })
  })
})

describe('useApiQuery', () => {
  function Probe({ path }: { path: string | null }) {
    const q = useApiQuery<{ n: number }>(path)
    return <div data-testid="out">{JSON.stringify({ n: q.data?.n, cache: q.fromCache, loading: q.loading, err: q.error?.status ?? null })}</div>
  }
  const out = () => JSON.parse(screen.getByTestId('out').textContent!)

  it('fetches, caches, and shows the saved copy when offline (no error screen)', async () => {
    await signInAs([])
    mockApi({ 'GET /thing': { body: { n: 1 } } })
    const { unmount } = render(<Probe path="/thing" />)
    await waitFor(() => expect(out()).toMatchObject({ n: 1, cache: false }))
    unmount()

    setOnline(false)
    render(<Probe path="/thing" />)
    await waitFor(() => expect(out()).toMatchObject({ n: 1, cache: true, loading: false, err: null }))
  })
  it('refreshes after a write or finished sync (invalidateApi)', async () => {
    await signInAs([])
    let n = 1
    mockApi({ 'GET /thing': () => ({ body: { n } }) })
    render(<Probe path="/thing" />)
    await waitFor(() => expect(out().n).toBe(1))
    n = 2
    act(() => invalidateApi())
    await waitFor(() => expect(out().n).toBe(2))
  })
  it('keeps the saved copy when the server is unreachable, but reports a real server refusal', async () => {
    await signInAs([])
    mockApi({ 'GET /thing': { body: { n: 1 } } })
    const { unmount } = render(<Probe path="/thing" />)
    await waitFor(() => expect(out().n).toBe(1))
    unmount()
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('down')))
    render(<Probe path="/thing" />)
    await waitFor(() => expect(out()).toMatchObject({ n: 1, cache: true, err: null, loading: false }))
  })
  it('reports a 403 as an error', async () => {
    await signInAs([])
    mockApi({ 'GET /secret': { status: 403, body: { message: 'Forbidden resource' } } })
    render(<Probe path="/secret" />)
    await waitFor(() => expect(out().err).toBe(403))
  })
  it('does nothing when disabled', async () => {
    await signInAs([])
    const api = mockApi({})
    render(<Probe path={null} />)
    await new Promise((r) => setTimeout(r, 20))
    expect(api.calls).toHaveLength(0)
    expect(ApiError).toBeDefined()
  })
})

describe('warmCache', () => {
  it('downloads only what the user may read, saves it under the screens\' own keys, and survives failures', async () => {
    const { warmCache } = await import('./warm')
    await signInAs(['customers:read'], { extraRoutes: {
      'GET /customers': { body: [{ id: 'c1' }] },
      'GET /locations/cities': { status: 403, body: { message: 'Forbidden' } },
      'GET /locations/territories': { body: [] },
    } })
    const api = mockApi({
      'GET /customers': { body: [{ id: 'c1' }] },
      'GET /locations/cities': { status: 403, body: { message: 'Forbidden' } },
      'GET /locations/territories': { body: [] },
    })
    const saved = await warmCache()
    expect(saved).toBe(2) // customers + territories; cities refused; /branches skipped (no permission)
    expect(api.calls.map((c) => c.path).sort()).toEqual(['/customers', '/license/status', '/locations/cities', '/locations/territories'])
    expect((await readCache(authStore.db()!, cacheKey('b1', '/customers')))?.body).toEqual([{ id: 'c1' }])
  })
  it('does nothing offline', async () => {
    const { warmCache } = await import('./warm')
    await signInAs(['customers:read'])
    const api = mockApi({})
    setOnline(false)
    expect(await warmCache()).toBe(0)
    expect(api.calls).toHaveLength(0)
  })
})
