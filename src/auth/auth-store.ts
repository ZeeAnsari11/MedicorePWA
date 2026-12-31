import { useSyncExternalStore } from 'react'
import { ApiError, apiFetch, setApiHooks } from '@/api/client'
import { accountDbName, UserDb } from '@/db'
import { clearRegistry, readRegistry, writeRegistry } from '@/db/registry'
import { requestPersistence } from '@/db/storage'
import { syncStatusStore } from '@/stores/sync-status'
import { loadToken, markUnlocked, saveToken, wasUnlockedThisSession } from './token-session'
import { clearPin, hasPin, installPin, validatePinFormat, verifyPin, type ServerPin, type VerifyResult } from './pin'
import { isAdmin } from './permissions'
import type { BranchLite, LoginResponse, MeResponse, SessionRecord } from './types'

export type Phase = 'booting' | 'fatal' | 'signedOut' | 'reauth' | 'needsPinSetup' | 'locked' | 'active' | 'limited'

type State = {
  /** True until the first init() has read this device's database. */
  booting: boolean
  /** The device database cannot be used (blocked storage, or newer than this build). Data is left untouched. */
  fatalError: string | null
  record: SessionRecord | null
  /** Access token lives in memory; a copy in localStorage (until the token expires) lets a refresh or a restart keep the sign-in, offline too. Never in the device database. */
  token: string | null
  locked: boolean
  pinConfigured: boolean
  pinSetupDeferred: boolean
  reauth: boolean
  /** The server rejected our token (expired/revoked). Local data is kept; uploads need a new sign-in. */
  sessionExpired: boolean
}

export type Snapshot = State & { phase: Phase }

/** Set from the lock screen's "Forgot PIN": the next successful sign-in drops the old PIN so a new one is asked for. */
let resetPinOnSignIn = false

export class LoginError extends Error {
  readonly code: 'platform_admin' | 'wrong_user' | 'device_holds_other_user' | 'org_required'
  constructor(code: LoginError['code'], message: string) {
    super(message)
    this.name = 'LoginError'
    this.code = code
  }
}

function derivePhase(s: State): Phase {
  if (s.booting) return 'booting'
  if (s.fatalError) return 'fatal'
  if (s.reauth) return 'reauth'
  if (!s.record) return 'signedOut'
  if (!s.token && !s.pinConfigured) return 'signedOut' // cannot resume offline without a PIN; data stays, sign in as same user
  if (s.locked) return 'locked'
  if (s.token && !s.pinConfigured && !s.pinSetupDeferred) return 'needsPinSetup'
  return s.token ? 'active' : 'limited'
}

const EMPTY: State = {
  booting: true,
  fatalError: null,
  record: null,
  token: null,
  locked: false,
  pinConfigured: false,
  pinSetupDeferred: false,
  reauth: false,
  sessionExpired: false,
}

let state: State = EMPTY
let snapshot: Snapshot = { ...state, phase: derivePhase(state) }
let db: UserDb | null = null
const listeners = new Set<() => void>()

function commit(patch: Partial<State>) {
  if ('token' in patch) saveToken(patch.token ?? null)
  state = { ...state, ...patch }
  snapshot = { ...state, phase: derivePhase(state) }
  listeners.forEach((l) => l())
}

/** The outbox is the single source of truth for "not confirmed" — the UI chip just mirrors it. */
const mirrorCounts = (c: { pending: number; needsAttention: number }) => syncStatusStore.set(c)

async function openDb(name: string): Promise<UserDb> {
  return UserDb.openNamed(name, { onOutboxChange: mirrorCounts })
}

function closeDb() {
  db?.close()
  db = null
}

setApiHooks({
  getToken: () => state.token,
  getBranchHeader: () => (isAdmin(state.record) ? state.record?.selectedBranch ?? null : null),
  onUnauthorized: () => {
    if (state.token) commit({ token: null, sessionExpired: true })
  },
})

/**
 * The PIN belongs to the account (the web app uses the same one): this brings the device's copy in step with the server's.
 * Returns whether a PIN is configured, or null when the server could not be asked (offline, older server): keep what the device has.
 */
async function syncPin(token: string, userId: string): Promise<boolean | null> {
  if (!db) return null
  try {
    const r = await apiFetch<{ configured: boolean; record?: ServerPin }>('/auth/pin', { token })
    if (r.configured && r.record) {
      await installPin(db, userId, r.record)
      return true
    }
    if (!r.configured) {
      await clearPin(db) // the account has no PIN (never set, or removed on the web): a new one is asked for
      return false
    }
  } catch {
    /* unknown */
  }
  return null
}

async function fetchBranches(token: string): Promise<BranchLite[]> {
  try {
    const list = await apiFetch<BranchLite[]>('/branches', { token })
    return list.map((b) => ({ id: b.id, name: b.name, code: b.code, isMain: b.isMain, isActive: b.isActive }))
  } catch {
    return []
  }
}

/** Admins see every branch; a branch user sees only their own (so forms can name it and lock to it). */
export function visibleBranches(me: Pick<MeResponse, 'branchId' | 'tenantRole' | 'systemRole'> & { permissions?: string[] }, all: BranchLite[]): BranchLite[] {
  return isAdmin({ permissions: [], ...me }) ? all : all.filter((b) => b.id === me.branchId)
}

function defaultBranchSelection(branches: BranchLite[], previous: string | null): string | null {
  const active = branches.filter((b) => b.isActive)
  if (active.length === 1) return active[0].id // admin with one branch is pinned to it
  if (previous === 'all' || active.some((b) => b.id === previous)) return previous
  return 'all'
}

function toRecord(me: MeResponse, branches: BranchLite[], previous: SessionRecord | null): SessionRecord {
  const admin = isAdmin(me)
  return {
    userId: me.userId,
    tenantId: me.tenantId,
    username: me.username,
    fullName: me.fullName,
    tenantRole: me.tenantRole,
    systemRole: me.systemRole,
    branchId: me.branchId,
    permissions: me.permissions,
    branches,
    selectedBranch: admin
      ? defaultBranchSelection(branches, previous?.userId === me.userId ? previous.selectedBranch : null)
      : null,
    savedAt: Date.now(),
  }
}

async function persistRecord(record: SessionRecord) {
  await db?.meta.set('session', record)
}

const signedOutState = (): Partial<State> => ({
  record: null,
  token: null,
  locked: false,
  pinConfigured: false,
  pinSetupDeferred: false,
  reauth: false,
  sessionExpired: false,
})

export const authStore = {
  get: (): Snapshot => snapshot,
  subscribe(l: () => void) {
    listeners.add(l)
    return () => listeners.delete(l)
  },
  /** The open per-user database, or null when nobody is signed in on this device. */
  db: (): UserDb | null => db,

  /**
   * Reads this device's database, as on every app start. Safe to call again (tests use it to simulate
   * a restart). Never deletes anything.
   */
  async init(): Promise<void> {
    commit({ booting: true, fatalError: null })
    closeDb()
    const savedToken = loadToken() // set when the app was refreshed or reopened while the last sign-in is still valid
    const reg = readRegistry()
    if (!reg) {
      mirrorCounts({ pending: 0, needsAttention: 0 })
      commit({ ...signedOutState(), booting: false })
      return
    }
    try {
      db = await openDb(reg.dbName)
      const record = (await db.meta.get<SessionRecord>('session')) ?? null
      if (!record) {
        closeDb()
        clearRegistry()
        mirrorCounts({ pending: 0, needsAttention: 0 })
        commit({ ...signedOutState(), booting: false })
        return
      }
      const pinConfigured = await hasPin(db, record.userId)
      await db.emitCounts()
      commit({
        ...signedOutState(),
        booting: false,
        record,
        // A refreshed or reopened app keeps its sign-in; the server still rejects the token if it was revoked (then: sign in again).
        token: savedToken,
        pinSetupDeferred: !!savedToken && !pinConfigured,
        pinConfigured,
        // Reopening the app starts locked when a PIN exists; refreshing the page while already unlocked does not.
        locked: pinConfigured && !(savedToken && db.protector.level === 'L1' && wasUnlockedThisSession()),
      })
    } catch (e) {
      closeDb()
      commit({ ...signedOutState(), booting: false, fatalError: e instanceof Error ? e.message : 'Local storage failed to open' })
    }
  },

  async login(req: { username: string; password: string; organization?: string }): Promise<void> {
    const org = req.organization?.trim()
    const res = await apiFetch<LoginResponse>('/auth/login', {
      method: 'POST',
      anonymous: true,
      body: { username: req.username.trim(), password: req.password, ...(org ? { organization: org } : {}) },
    }).catch((e: unknown) => {
      if (e instanceof ApiError && e.status === 409) throw new LoginError('org_required', e.message)
      throw e
    })
    const me = await apiFetch<MeResponse>('/auth/me', { token: res.accessToken })

    if (me.systemRole === 'SUPER_ADMIN') {
      throw new LoginError('platform_admin', 'Platform administrators use the web console, not this app.')
    }

    const nextName = await accountDbName(me.tenantId, me.userId)
    const prevReg = readRegistry()
    const prev = state.record
    const sameUser = prevReg?.dbName === nextName

    // Pending operations always belong to the user who created them (plan §6.4) — judged from the outbox itself.
    if (state.reauth && prev && !sameUser) {
      throw new LoginError('wrong_user', `Sign in as ${prev.username} to continue syncing this device's data.`)
    }
    if (prev && !sameUser && db) {
      const { pending, needsAttention } = await db.emitCounts()
      if (pending + needsAttention > 0) {
        throw new LoginError(
          'device_holds_other_user',
          `This device holds ${pending + needsAttention} unsynced change(s) for ${prev.username}. They must be synced by that user first.`,
        )
      }
    }

    // Nothing unsynced: the previous account's local data is removed so it cannot leak to the new user.
    if (prevReg && !sameUser) {
      const old = db
      closeDb()
      if (old) await old.destroy()
      clearRegistry()
    }

    if (!db) db = await openDb(nextName)
    const branches = visibleBranches(me, await fetchBranches(res.accessToken))
    const record = toRecord(me, branches, sameUser ? prev : null)
    await persistRecord(record)
    writeRegistry({ dbName: nextName, tenantId: me.tenantId, userId: me.userId, username: me.username })
    await db.emitCounts()
    if (resetPinOnSignIn && sameUser) {
      await apiFetch('/auth/pin', { method: 'DELETE', token: res.accessToken }).catch(() => undefined)
      await clearPin(db)
    }
    resetPinOnSignIn = false
    const pinConfigured = (await syncPin(res.accessToken, me.userId)) ?? (await hasPin(db, me.userId))
    void requestPersistence() // best effort; protects against eviction under storage pressure
    commit({
      record,
      token: res.accessToken,
      locked: false,
      reauth: false,
      sessionExpired: false,
      pinSetupDeferred: false,
      pinConfigured,
      fatalError: null,
    })
  },

  /** Update the permission snapshot from the server (called when online and signed in). */
  async refreshMe(signal?: AbortSignal): Promise<void> {
    if (!state.token || !state.record) return
    const me = await apiFetch<MeResponse>('/auth/me', { signal })
    // If the branch list can't be fetched, keep the cached one rather than dropping it.
    const fetched = visibleBranches(me, await fetchBranches(state.token))
    const branches = fetched.length ? fetched : state.record.branches
    const record = toRecord(me, branches, state.record)
    await persistRecord(record)
    const synced = await syncPin(state.token, record.userId)
    commit(synced === null || synced === state.pinConfigured ? { record } : { record, pinConfigured: synced })
  },

  async completePinSetup(pin: string): Promise<void> {
    if (!state.record || !db) return
    const problem = validatePinFormat(pin)
    if (problem) throw new Error(problem)
    if (!state.token) throw new Error('Connect to the internet to set a PIN')
    // The server keeps the account's PIN (the web app uses the same one); this device keeps a copy to unlock offline.
    const r = await apiFetch<{ record: ServerPin }>('/auth/pin', { method: 'PUT', body: { pin } })
    await installPin(db, state.record.userId, r.record)
    commit({ pinConfigured: true, pinSetupDeferred: false })
  },
  deferPinSetup() {
    commit({ pinSetupDeferred: true })
  },

  async unlock(pin: string): Promise<VerifyResult> {
    if (!state.record || !db) return { ok: false, reason: 'locked_out' }
    const result = await verifyPin(db, state.record.userId, pin)
    if (result.ok) {
      // Under L2 the same PIN opens the data key; under L1 there is nothing more to unlock.
      if (db.protector.level === 'L2') {
        try {
          await db.protector.unlock(pin)
        } catch {
          return { ok: false, reason: 'locked_out' }
        }
      }
      markUnlocked(true)
      commit({ locked: false })
    } else if (result.reason === 'locked_out') {
      commit({ pinConfigured: false }) // PIN dropped after too many guesses; data kept, sign-in required
    }
    return result
  },

  lock() {
    if (state.record && state.pinConfigured) {
      db?.protector.lock()
      markUnlocked(false)
      commit({ locked: true })
    }
  },

  /** Ask for a new server sign-in as the same user without touching local data. */
  startReauth() {
    if (state.record) commit({ reauth: true })
  },
  cancelReauth() {
    resetPinOnSignIn = false
    commit({ reauth: false })
  },

  /** Forgot the PIN: sign in with the password, then choose a new PIN. Local data is kept. */
  startPinReset() {
    if (!state.record) return
    resetPinOnSignIn = true
    commit({ reauth: true })
  },
  /** Signed in and unlocked: drop the PIN and go straight to choosing a new one. Needs the server sign-in (the new PIN screen is only shown with one). */
  async resetPin(): Promise<void> {
    if (!state.record || !state.token || !db) return
    await apiFetch('/auth/pin', { method: 'DELETE' })
    await clearPin(db)
    commit({ pinConfigured: false, pinSetupDeferred: false, locked: false })
  },

  async setBranch(selection: string) {
    const rec = state.record
    if (!rec || !isAdmin(rec)) return
    const next = { ...rec, selectedBranch: selection }
    await persistRecord(next)
    commit({ record: next })
  },

  /**
   * Never silently deletes unsynced work. With `keepLocalData` the database and PIN stay so the same user
   * can resume. Removing local data is refused (judged from the outbox, not the UI) while anything is unconfirmed.
   */
  async signOut(opts: { keepLocalData: boolean }): Promise<void> {
    if (opts.keepLocalData) {
      db?.protector.lock()
      commit({ token: null, reauth: false, sessionExpired: false, locked: state.pinConfigured })
      return
    }
    if (db) {
      const { pending, needsAttention } = await db.emitCounts()
      if (pending + needsAttention > 0) throw new Error('Refusing to remove local data while changes are unconfirmed')
      const old = db
      closeDb()
      await old.destroy()
    }
    clearRegistry()
    mirrorCounts({ pending: 0, needsAttention: 0 })
    commit(signedOutState())
  },
}

export function useAuth(): Snapshot {
  return useSyncExternalStore(authStore.subscribe, authStore.get)
}
