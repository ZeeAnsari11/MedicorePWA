import Dexie from 'dexie'
import { markUnlocked } from './token-session'
import { vi } from 'vitest'
import { apiFetch, ApiError } from '@/api/client'
import { MIGRATIONS, UserDb } from '@/db'
import { readRegistry } from '@/db/registry'
import { syncStatusStore } from '@/stores/sync-status'
import { loginBody, meBody, mockApi, pinRoutes, resetPinServer } from '@/test/mock-api'
import { makeOp, resetDevice } from '@/test/db'
import { authStore, LoginError } from './auth-store'
import { hasPin } from './pin'

const baseRoutes = () => ({
  ...pinRoutes(),
  'POST /auth/login': { body: loginBody() },
  'GET /auth/me': { body: meBody() },
  'GET /branches': { body: [] },
})
const creds = { username: 'cashier1', password: 'pw' }
const otherUser = () => ({
  ...baseRoutes(),
  'POST /auth/login': { body: loginBody({ userId: 'u2', username: 'other' }) },
  'GET /auth/me': { body: meBody({ userId: 'u2', username: 'other' }) },
})
const dbNames = async () => (await Dexie.getDatabaseNames()).filter((n) => n.startsWith('medicore-'))

beforeEach(resetDevice)

describe('authStore.login', () => {
  it('keeps the permission snapshot in the user database and never stores the token in the database (only a copy in localStorage until it expires)', async () => {
    mockApi(baseRoutes())
    await authStore.login(creds)
    const s = authStore.get()
    expect(s.token).toBe('token-abc')
    expect(s.record?.permissions).toContain('sales:read')
    expect(s.phase).toBe('needsPinSetup')

    const stored = JSON.stringify(await authStore.db()!.dexie.table('meta').toArray())
    expect(stored).toContain('sales:read')
    expect(stored).not.toContain('token-abc')
    expect(JSON.stringify({ ...localStorage })).not.toContain('sales:read') // permissions stay in the user database
    expect(JSON.stringify({ ...localStorage })).not.toContain('sales:read') // only a pointer lives in localStorage
  })

  it('surfaces bad credentials and stays signed out', async () => {
    mockApi({ ...baseRoutes(), 'POST /auth/login': { status: 401, body: { message: 'Invalid username or password' } } })
    await expect(authStore.login(creds)).rejects.toMatchObject({ status: 401 })
    expect(authStore.get().phase).toBe('signedOut')
    expect(await dbNames()).toHaveLength(0) // nothing is created for a failed login
  })

  it('asks for an organization code on 409 and sends it next time', async () => {
    const api = mockApi({ ...baseRoutes(), 'POST /auth/login': (r) => (
      (r.body as { organization?: string }).organization
        ? { body: loginBody() }
        : { status: 409, body: { message: 'Enter your organization code' } }
    ) })
    await expect(authStore.login(creds)).rejects.toMatchObject({ code: 'org_required' })
    await authStore.login({ ...creds, organization: ' acme ' })
    expect(api.last('POST /auth/login')?.body).toMatchObject({ organization: 'acme' })
  })

  it('rejects platform super admins without creating any local data', async () => {
    mockApi({ ...baseRoutes(), 'GET /auth/me': { body: meBody({ systemRole: 'SUPER_ADMIN' }) } })
    await expect(authStore.login(creds)).rejects.toBeInstanceOf(LoginError)
    expect(authStore.get().record).toBeNull()
    expect(await dbNames()).toHaveLength(0)
  })

  it('pins a single-branch admin to that branch and sends X-Branch-Id on GET only', async () => {
    const api = mockApi({
      ...baseRoutes(),
      'GET /auth/me': { body: meBody({ tenantRole: 'TENANT_SUPER_ADMIN', permissions: [] }) },
      'GET /branches': { body: [{ id: 'b9', name: 'Main', code: 'MN', isMain: true, isActive: true }] },
      'GET /ping': { body: {} },
      'POST /ping': { body: {} },
    })
    await authStore.login(creds)
    expect(authStore.get().record?.selectedBranch).toBe('b9')
    await apiFetch('/ping')
    await apiFetch('/ping', { method: 'POST', body: {} })
    expect(api.last('GET /ping')?.headers.get('X-Branch-Id')).toBe('b9')
    expect(api.last('POST /ping')?.headers.get('X-Branch-Id')).toBeNull()
  })

  it('defaults a multi-branch admin to all branches and remembers a later choice (also after restart)', async () => {
    mockApi({
      ...baseRoutes(),
      'GET /auth/me': { body: meBody({ tenantRole: 'TENANT_SUPER_ADMIN' }) },
      'GET /branches': { body: [
        { id: 'b1', name: 'A', code: 'A', isMain: true, isActive: true },
        { id: 'b2', name: 'B', code: 'B', isMain: false, isActive: true },
      ] },
    })
    await authStore.login(creds)
    expect(authStore.get().record?.selectedBranch).toBe('all')
    await authStore.setBranch('b2')
    await authStore.init()
    expect(authStore.get().record?.selectedBranch).toBe('b2')
  })

  it('never sends a branch header for non-admins (the server pins them)', async () => {
    const api = mockApi({ ...baseRoutes(), 'GET /ping': { body: {} } })
    await authStore.login(creds)
    await apiFetch('/ping')
    expect(api.last('GET /ping')?.headers.get('X-Branch-Id')).toBeNull()
  })
})

describe('device ownership', () => {
  it("blocks another user's login while the first user has unsynced work in the outbox", async () => {
    mockApi(baseRoutes())
    await authStore.login(creds)
    await authStore.db()!.outbox.add(makeOp())
    await authStore.signOut({ keepLocalData: true })

    mockApi(otherUser())
    await expect(authStore.login({ username: 'other', password: 'pw' })).rejects.toMatchObject({
      code: 'device_holds_other_user',
    })
    expect(authStore.get().record?.userId).toBe('u1')
    expect(await dbNames()).toHaveLength(1)
    expect((await authStore.db()!.outbox.list()).length).toBe(1) // untouched
  })

  it('also blocks while an operation is rejected and still needs a decision', async () => {
    mockApi(baseRoutes())
    await authStore.login(creds)
    await authStore.db()!.outbox.add(makeOp({ status: 'rejected' }))
    await authStore.signOut({ keepLocalData: true })
    mockApi(otherUser())
    await expect(authStore.login({ username: 'other', password: 'pw' })).rejects.toMatchObject({
      code: 'device_holds_other_user',
    })
  })

  it("when nothing is unsynced, another user replaces the first user's local database", async () => {
    mockApi(baseRoutes())
    await authStore.login(creds)
    await authStore.completePinSetup('482915')
    await authStore.db()!.outbox.add(makeOp({ status: 'applied' })) // confirmed work does not block
    const firstDb = (await dbNames())[0]
    await authStore.signOut({ keepLocalData: true })

    resetPinServer() // a different account has its own (no) PIN on the server
    mockApi(otherUser())
    await authStore.login({ username: 'other', password: 'pw' })
    expect(authStore.get().record?.userId).toBe('u2')
    expect(authStore.get().pinConfigured).toBe(false)
    const names = await dbNames()
    expect(names).toHaveLength(1)
    expect(names[0]).not.toBe(firstDb)
    expect(readRegistry()?.userId).toBe('u2')
  })

  it('re-authentication must be the same user', async () => {
    mockApi(baseRoutes())
    await authStore.login(creds)
    await authStore.completePinSetup('482915')
    await authStore.signOut({ keepLocalData: true })
    authStore.startReauth()
    mockApi(otherUser())
    await expect(authStore.login({ username: 'other', password: 'pw' })).rejects.toMatchObject({ code: 'wrong_user' })
    expect(authStore.get().record?.userId).toBe('u1')
  })
})

describe('session lifecycle', () => {
  it('a 401 drops the token but keeps local data and the snapshot', async () => {
    mockApi({ ...baseRoutes(), 'GET /orders': { status: 401, body: { message: 'Unauthorized' } } })
    await authStore.login(creds)
    await authStore.completePinSetup('482915')
    await expect(apiFetch('/orders')).rejects.toBeInstanceOf(ApiError)
    const s = authStore.get()
    expect(s.token).toBeNull()
    expect(s.sessionExpired).toBe(true)
    expect(s.record?.userId).toBe('u1')
    expect(s.phase).toBe('limited')
  })

  it('refreshMe applies revoked permissions to the persisted snapshot', async () => {
    mockApi(baseRoutes())
    await authStore.login(creds)
    mockApi({ ...baseRoutes(), 'GET /auth/me': { body: meBody({ permissions: ['dashboard:read'] }) } })
    await authStore.refreshMe()
    expect(authStore.get().record?.permissions).toEqual(['dashboard:read'])
    await authStore.init() // restart
    expect(authStore.get().record?.permissions).toEqual(['dashboard:read'])
  })

  it('restart: locked behind the PIN, then limited (no token) after unlocking', async () => {
    mockApi(baseRoutes())
    await authStore.login(creds)
    await authStore.completePinSetup('482915')
    await authStore.init()
    expect(authStore.get().phase).toBe('locked')
    expect(await authStore.unlock('000123')).toMatchObject({ ok: false })
    expect(authStore.get().phase).toBe('locked')
    expect(await authStore.unlock('482915')).toEqual({ ok: true })
    expect(authStore.get().phase).toBe('limited')
    expect(authStore.get().token).toBeNull()
  })

  describe('closing and reopening the app within the 24 h sign-in', () => {
    const jwt = (secondsLeft: number) => `h.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + secondsLeft }))}.s`
    const loginWith = (token: string) => mockApi({ ...baseRoutes(), 'POST /auth/login': { body: { ...loginBody(), accessToken: token } } })

    it('without a PIN: reopened (even offline) it is still signed in', async () => {
      loginWith(jwt(86_000))
      await authStore.login(creds)
      authStore.deferPinSetup()
      await authStore.init() // closed and reopened
      expect(authStore.get().phase).toBe('active')
      expect(authStore.get().token).not.toBeNull()
    })

    it('with a PIN: the lock screen comes first, then the session resumes', async () => {
      loginWith(jwt(86_000))
      await authStore.login(creds)
      await authStore.completePinSetup('482915')
      sessionStorage.clear() // the app was closed: nothing remembers it was unlocked
      await authStore.init()
      expect(authStore.get().phase).toBe('locked')
      expect(await authStore.unlock('482915')).toEqual({ ok: true })
      expect(authStore.get().phase).toBe('active')
    })

    it('with a PIN: refreshing the page while unlocked stays on the same screen (no lock)', async () => {
      loginWith(jwt(86_000))
      await authStore.login(creds)
      await authStore.completePinSetup('482915')
      markUnlocked(true) // what the app does once the user is past the lock screen
      await authStore.init() // page refresh
      expect(authStore.get().phase).toBe('active')
      authStore.lock()
      await authStore.init() // refresh after locking: still locked
      expect(authStore.get().phase).toBe('locked')
    })

    it('after the 24 h the token expires and a server sign-in is needed again', async () => {
      loginWith(jwt(-60))
      await authStore.login(creds)
      authStore.deferPinSetup()
      await authStore.init()
      expect(authStore.get().phase).toBe('signedOut')
      expect(authStore.get().token).toBeNull()
    })

    it('signing out removes the stored token', async () => {
      loginWith(jwt(86_000))
      await authStore.login(creds)
      await authStore.signOut({ keepLocalData: true })
      await authStore.init()
      expect(authStore.get().token).toBeNull()
      expect(localStorage.getItem('medicore.session-token')).toBeNull()
    })
  })

  it('too many wrong PINs drop the PIN (sign-in required) but keep the data', async () => {
    mockApi(baseRoutes())
    await authStore.login(creds)
    await authStore.completePinSetup('482915')
    await authStore.db()!.outbox.add(makeOp())
    await authStore.init()
    let now = Date.now()
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    for (let i = 0; i < 10; i++) {
      await authStore.unlock('000123')
      now += 10 * 60_000
    }
    vi.restoreAllMocks()
    expect(authStore.get().phase).toBe('signedOut')
    expect(await hasPin(authStore.db()!, 'u1')).toBe(false)
    expect(await authStore.db()!.outbox.unconfirmedCount()).toBe(1)
  })

  it('restart without a PIN requires a server sign-in (data is kept, not deleted)', async () => {
    mockApi(baseRoutes())
    await authStore.login(creds)
    authStore.deferPinSetup()
    await authStore.init()
    expect(authStore.get().phase).toBe('signedOut')
    expect(authStore.get().record?.userId).toBe('u1')
    expect(await dbNames()).toHaveLength(1)
  })

  it('signing in again as the same user after a restart restores the same database', async () => {
    mockApi(baseRoutes())
    await authStore.login(creds)
    const op = makeOp()
    await authStore.db()!.outbox.add(op)
    await authStore.init() // restart, no PIN
    await authStore.login(creds)
    expect((await authStore.db()!.outbox.get(op.opId))?.opId).toBe(op.opId)
    expect(await dbNames()).toHaveLength(1)
  })

  it('signOut refuses to remove local data while changes are unconfirmed (judged from the outbox)', async () => {
    mockApi(baseRoutes())
    await authStore.login(creds)
    await authStore.db()!.outbox.add(makeOp())
    syncStatusStore.set({ pending: 0, needsAttention: 0 }) // a stale/wrong UI counter must not matter
    await expect(authStore.signOut({ keepLocalData: false })).rejects.toThrow(/unconfirmed/)
    expect(authStore.get().record).not.toBeNull()
    expect(await dbNames()).toHaveLength(1)

    await authStore.signOut({ keepLocalData: true })
    expect(authStore.get().record).not.toBeNull()
    expect(authStore.get().token).toBeNull()
  })

  it('signOut with nothing pending deletes the account database and pointer', async () => {
    mockApi(baseRoutes())
    await authStore.login(creds)
    await authStore.completePinSetup('482915')
    await authStore.signOut({ keepLocalData: false })
    expect(authStore.get().record).toBeNull()
    expect(authStore.db()).toBeNull()
    expect(await dbNames()).toHaveLength(0)
    expect(readRegistry()).toBeNull()
  })
})

describe('outbox mirror and storage failures', () => {
  it('the unconfirmed counter follows the outbox, not manual updates', async () => {
    mockApi(baseRoutes())
    await authStore.login(creds)
    const db = authStore.db()!
    const op = makeOp()
    await db.outbox.add(op)
    await vi.waitFor(() => expect(syncStatusStore.get()).toMatchObject({ pending: 1, needsAttention: 0 }))
    await db.outbox.update(op.opId, { status: 'rejected' })
    await vi.waitFor(() => expect(syncStatusStore.get()).toMatchObject({ pending: 0, needsAttention: 1 }))
    await db.outbox.update(op.opId, { status: 'applied' })
    await vi.waitFor(() => expect(syncStatusStore.get()).toMatchObject({ pending: 0, needsAttention: 0 }))
  })

  it('counts survive a restart (read from the database at boot)', async () => {
    mockApi(baseRoutes())
    await authStore.login(creds)
    await authStore.completePinSetup('482915')
    await authStore.db()!.outbox.add(makeOp())
    syncStatusStore.set({ pending: 0 })
    await authStore.init()
    expect(syncStatusStore.get().pending).toBe(1)
  })

  it('shows a fatal state, and touches nothing, when the stored database is newer than this build', async () => {
    mockApi(baseRoutes())
    await authStore.login(creds)
    await authStore.completePinSetup('482915')
    const name = readRegistry()!.dbName
    authStore.db()!.close()
    const newer = await UserDb.openNamed(name, { migrations: [...MIGRATIONS, { version: 9, stores: { later: 'id' } }] })
    newer.close()

    await authStore.init()
    expect(authStore.get().phase).toBe('fatal')
    expect(authStore.get().fatalError).toMatch(/newer version/)
    expect(await dbNames()).toEqual([name])
    expect(readRegistry()?.dbName).toBe(name) // pointer kept so a later, updated build finds it
  })
})

describe('visibleBranches', () => {
  const all = [{ id: 'a', name: 'Main', code: 'M', isMain: true, isActive: true }, { id: 'b', name: 'B2', code: 'B', isMain: false, isActive: true }]
  it('an admin sees every branch, a branch user only their own', async () => {
    const { visibleBranches } = await import('./auth-store')
    expect(visibleBranches({ tenantRole: 'TENANT_SUPER_ADMIN', branchId: undefined }, all)).toHaveLength(2)
    expect(visibleBranches({ tenantRole: 'TENANT_USER', branchId: 'a' }, all).map((b) => b.id)).toEqual(['a'])
    expect(visibleBranches({ tenantRole: 'TENANT_USER', branchId: undefined }, all)).toEqual([])
  })
})
