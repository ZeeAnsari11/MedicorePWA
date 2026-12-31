import { vi } from 'vitest'
import { openTestDb, resetDatabases } from '@/test/db'
import { clearPin, hasPin, setPin, validatePinFormat, verifyPin } from './pin'

afterEach(async () => {
  vi.restoreAllMocks()
  await resetDatabases()
})

describe('PIN app lock', () => {
  it('validates format', () => {
    expect(validatePinFormat('123')).toMatch(/at least 4/)
    expect(validatePinFormat('12ab56')).toMatch(/digits only/)
    expect(validatePinFormat('111111')).toMatch(/repeating/)
    expect(validatePinFormat('4829')).toBeNull()
    expect(validatePinFormat('482915')).toBeNull()
  })

  it('stores only a salted hash in the user database, never the PIN', async () => {
    const db = await openTestDb()
    await setPin(db, 'u1', '482915')
    expect(await hasPin(db, 'u1')).toBe(true)
    expect(await hasPin(db, 'other')).toBe(false)
    expect(JSON.stringify(await db.dexie.table('meta').toArray())).not.toContain('482915')
    expect(localStorage.length).toBe(0)
  })

  it('is scoped to its own database', async () => {
    const a = await openTestDb('u1')
    const b = await openTestDb('u2')
    await setPin(a, 'u1', '482915')
    expect(await hasPin(b, 'u1')).toBe(false)
  })

  it('accepts the right PIN and rejects a wrong one', async () => {
    const db = await openTestDb()
    await setPin(db, 'u1', '482915')
    expect((await verifyPin(db, 'u1', '000123')).ok).toBe(false)
    expect(await verifyPin(db, 'u1', '482915')).toEqual({ ok: true })
  })

  it('applies a cooldown after 5 failures, then recovers when time passes', async () => {
    const db = await openTestDb()
    await setPin(db, 'u1', '482915')
    const t0 = Date.now()
    for (let i = 0; i < 4; i++) expect(await verifyPin(db, 'u1', '000123')).toMatchObject({ reason: 'wrong' })
    expect(await verifyPin(db, 'u1', '000123')).toMatchObject({ ok: false, reason: 'cooldown' })
    // even the correct PIN is refused during the cooldown
    expect(await verifyPin(db, 'u1', '482915')).toMatchObject({ reason: 'cooldown' })
    vi.spyOn(Date, 'now').mockReturnValue(t0 + 60_000)
    expect(await verifyPin(db, 'u1', '482915')).toEqual({ ok: true })
  })

  it('persists the failure count across restarts (cannot be reset by reopening the app)', async () => {
    const db = await openTestDb()
    await setPin(db, 'u1', '482915')
    for (let i = 0; i < 5; i++) await verifyPin(db, 'u1', '000123')
    const reopened = await openTestDb()
    expect(await verifyPin(reopened, 'u1', '482915')).toMatchObject({ reason: 'cooldown' })
  })

  it('drops the PIN after 10 failures but keeps all other data', async () => {
    const db = await openTestDb()
    await db.meta.set('keep', 'me')
    await setPin(db, 'u1', '482915')
    let now = Date.now()
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    let last: Awaited<ReturnType<typeof verifyPin>> = { ok: true }
    for (let i = 0; i < 10; i++) {
      last = await verifyPin(db, 'u1', '000123')
      now += 10 * 60_000 // skip any cooldown
    }
    expect(last).toEqual({ ok: false, reason: 'locked_out' })
    expect(await hasPin(db, 'u1')).toBe(false)
    expect(await db.meta.get('keep')).toBe('me')
  })

  it('clearPin removes it', async () => {
    const db = await openTestDb()
    await setPin(db, 'u1', '482915')
    await clearPin(db)
    expect(await hasPin(db, 'u1')).toBe(false)
  })
})
