/**
 * Optional at-rest protection (plan §6.3).
 *   L1 (default): no app-level encryption. Relies on OS disk encryption + the app lock.
 *   L2: selected fields are AES-GCM encrypted with a random data key (DEK). The DEK is wrapped by a
 *       key derived (PBKDF2) from the user's PIN/passphrase and held in memory only while unlocked.
 *
 * Honest limits: this does not protect against script running in this origin while unlocked, and a
 * short numeric PIN can be brute-forced offline from a copied database. The residual risk is documented
 * in the plan; the level is a user/admin decision (D3), so L1 stays the default until it is made.
 */
export type ProtectionLevel = 'L1' | 'L2'

export type CryptoConfig =
  | { level: 'L1' }
  | { level: 'L2'; kdf: 'PBKDF2-SHA256'; iterations: number; salt: string; wrapIv: string; wrappedDek: string }

export type Envelope = { v: 1; alg: 'A256GCM'; iv: string; ct: string }

export class LockedError extends Error {
  constructor() {
    super('Local data is locked')
    this.name = 'LockedError'
  }
}
export class WrongSecretError extends Error {
  constructor() {
    super('Wrong PIN or passphrase')
    this.name = 'WrongSecretError'
  }
}

const DEFAULT_ITERATIONS = 310_000
const enc = new TextEncoder()
const dec = new TextDecoder()
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b)))
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
const bs = (u: Uint8Array) => u as BufferSource
const AES = { name: 'AES-GCM', length: 256 } as const

async function deriveKek(secret: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: bs(salt), iterations },
    base,
    AES,
    false,
    ['wrapKey', 'unwrapKey'],
  )
}

export class Protector {
  private dek: CryptoKey | null = null
  private cfg: CryptoConfig
  private readonly iterations: number

  constructor(config: CryptoConfig = { level: 'L1' }, opts: { iterations?: number } = {}) {
    this.cfg = config
    this.iterations = opts.iterations ?? DEFAULT_ITERATIONS
  }

  get config(): CryptoConfig {
    return this.cfg
  }
  get level(): ProtectionLevel {
    return this.cfg.level
  }
  /** L1 has nothing to unlock; L2 is unlocked while the DEK is in memory. */
  get unlocked(): boolean {
    return this.cfg.level === 'L1' || this.dek !== null
  }

  lock(): void {
    this.dek = null
  }

  /** Turn on L2 for a database. Returns the config the caller must persist. */
  async enable(secret: string): Promise<CryptoConfig> {
    const dek = await crypto.subtle.generateKey(AES, true, ['encrypt', 'decrypt'])
    const next = await this.wrapWith(secret, dek)
    this.cfg = next.config
    this.dek = next.usable
    return this.cfg
  }

  async unlock(secret: string): Promise<void> {
    if (this.cfg.level !== 'L2') return
    const c = this.cfg
    const kek = await deriveKek(secret, unb64(c.salt), c.iterations)
    try {
      this.dek = await crypto.subtle.unwrapKey('raw', bs(unb64(c.wrappedDek)), kek, { name: 'AES-GCM', iv: bs(unb64(c.wrapIv)) }, AES, false, ['encrypt', 'decrypt'])
    } catch {
      throw new WrongSecretError()
    }
  }

  /** Change the secret without re-encrypting data (only the wrapped key changes). */
  async rewrap(oldSecret: string, newSecret: string): Promise<CryptoConfig> {
    if (this.cfg.level !== 'L2') throw new Error('Protection is not enabled')
    const c = this.cfg
    const kek = await deriveKek(oldSecret, unb64(c.salt), c.iterations)
    let extractable: CryptoKey
    try {
      extractable = await crypto.subtle.unwrapKey('raw', bs(unb64(c.wrappedDek)), kek, { name: 'AES-GCM', iv: bs(unb64(c.wrapIv)) }, AES, true, ['encrypt', 'decrypt'])
    } catch {
      throw new WrongSecretError()
    }
    const next = await this.wrapWith(newSecret, extractable)
    this.cfg = next.config
    this.dek = next.usable
    return this.cfg
  }

  async seal(value: unknown, aad: string): Promise<Envelope> {
    const key = this.requireKey()
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: bs(iv), additionalData: bs(enc.encode(aad)) }, key, bs(enc.encode(JSON.stringify(value))))
    return { v: 1, alg: 'A256GCM', iv: b64(iv), ct: b64(ct) }
  }

  /** `aad` binds the ciphertext to its row, so a sealed blob copied to another row fails to open. */
  async open<T = unknown>(env: Envelope, aad: string): Promise<T> {
    const key = this.requireKey()
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bs(unb64(env.iv)), additionalData: bs(enc.encode(aad)) }, key, bs(unb64(env.ct)))
    return JSON.parse(dec.decode(pt)) as T
  }

  private requireKey(): CryptoKey {
    if (!this.dek) throw new LockedError()
    return this.dek
  }

  private async wrapWith(secret: string, dek: CryptoKey) {
    const salt = crypto.getRandomValues(new Uint8Array(16))
    const wrapIv = crypto.getRandomValues(new Uint8Array(12))
    const kek = await deriveKek(secret, salt, this.iterations)
    const wrapped = await crypto.subtle.wrapKey('raw', dek, kek, { name: 'AES-GCM', iv: bs(wrapIv) })
    const usable = await crypto.subtle.unwrapKey('raw', wrapped, kek, { name: 'AES-GCM', iv: bs(wrapIv) }, AES, false, ['encrypt', 'decrypt'])
    const config: CryptoConfig = {
      level: 'L2',
      kdf: 'PBKDF2-SHA256',
      iterations: this.iterations,
      salt: b64(salt),
      wrapIv: b64(wrapIv),
      wrappedDek: b64(wrapped),
    }
    return { config, usable }
  }
}
