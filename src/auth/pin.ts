import type { UserDb } from '@/db'

/**
 * APP LOCK ONLY. The PIN gates access to this device's local data. It is never sent to the server
 * and never replaces server authentication. A short numeric PIN can be brute-forced offline by
 * someone who copies the browser storage — the attempt counter below is a local speed bump,
 * not a real defence (see the security notes in the plan: encryption level is decision D3).
 * The salted hash lives in the user's own database (`meta.pin`), so it is removed with that account.
 */
const KEY = 'pin'
const ITERATIONS = 210_000
const MIN_LEN = 4
const MAX_LEN = 12
const COOLDOWN_AFTER = 5
const WIPE_AFTER = 10

type PinRecord = { userId: string; salt: string; hash: string; iterations: number; fails: number; lockUntil: number }

export type VerifyResult =
  | { ok: true }
  | { ok: false; reason: 'wrong'; attemptsBeforeCooldown: number }
  | { ok: false; reason: 'cooldown'; retryAfterMs: number }
  | { ok: false; reason: 'locked_out' }

export function validatePinFormat(pin: string): string | null {
  if (!/^\d+$/.test(pin)) return 'Use digits only'
  if (pin.length < MIN_LEN) return `Use at least ${MIN_LEN} digits`
  if (pin.length > MAX_LEN) return `Use at most ${MAX_LEN} digits`
  if (/^(\d)\1+$/.test(pin)) return 'Avoid repeating a single digit'
  return null
}

const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b))
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

async function derive(pin: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    key,
    256,
  )
  return new Uint8Array(bits)
}

function equal(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]
  return d === 0
}

const load = (db: UserDb) => db.meta.get<PinRecord>(KEY)
const save = (db: UserDb, r: PinRecord) => db.meta.set(KEY, r)

export async function hasPin(db: UserDb, userId: string): Promise<boolean> {
  return (await load(db))?.userId === userId
}

export async function clearPin(db: UserDb): Promise<void> {
  await db.meta.delete(KEY)
}

/** The account's PIN as the server keeps it (the same PBKDF2 scheme), so this device can check it offline. */
export type ServerPin = { salt: string; hash: string; iterations: number }

/** Keeps a copy of the account's PIN on this device (the wrong-guess counter survives while the PIN is unchanged). */
export async function installPin(db: UserDb, userId: string, rec: ServerPin): Promise<void> {
  const cur = await load(db)
  if (cur && cur.userId === userId && cur.salt === rec.salt && cur.hash === rec.hash) return
  await save(db, { userId, salt: rec.salt, hash: rec.hash, iterations: rec.iterations, fails: 0, lockUntil: 0 })
}

/** A PIN's hash in the server's format (used by test servers). */
export async function derivePinRecord(pin: string): Promise<ServerPin> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  return { salt: b64(salt), hash: b64(await derive(pin, salt, ITERATIONS)), iterations: ITERATIONS }
}

export async function setPin(db: UserDb, userId: string, pin: string): Promise<void> {
  const err = validatePinFormat(pin)
  if (err) throw new Error(err)
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const hash = await derive(pin, salt, ITERATIONS)
  await save(db, { userId, salt: b64(salt), hash: b64(hash), iterations: ITERATIONS, fails: 0, lockUntil: 0 })
}

export async function verifyPin(db: UserDb, userId: string, pin: string): Promise<VerifyResult> {
  const rec = await load(db)
  if (!rec || rec.userId !== userId) return { ok: false, reason: 'locked_out' }
  const now = Date.now()
  if (rec.lockUntil > now) return { ok: false, reason: 'cooldown', retryAfterMs: rec.lockUntil - now }

  const hash = await derive(pin, unb64(rec.salt), rec.iterations)
  if (equal(hash, unb64(rec.hash))) {
    await save(db, { ...rec, fails: 0, lockUntil: 0 })
    return { ok: true }
  }

  const fails = rec.fails + 1
  if (fails >= WIPE_AFTER) {
    // Too many guesses: drop the PIN so only a full server sign-in can unlock again. Local data is NOT deleted.
    await clearPin(db)
    return { ok: false, reason: 'locked_out' }
  }
  const lockUntil = fails >= COOLDOWN_AFTER ? now + 30_000 * 2 ** (fails - COOLDOWN_AFTER) : 0
  await save(db, { ...rec, fails, lockUntil })
  return lockUntil
    ? { ok: false, reason: 'cooldown', retryAfterMs: lockUntil - now }
    : { ok: false, reason: 'wrong', attemptsBeforeCooldown: COOLDOWN_AFTER - fails }
}
