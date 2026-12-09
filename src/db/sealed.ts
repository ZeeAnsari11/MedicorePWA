import { LockedError, type Envelope, type Protector } from '@/security/crypto'

/**
 * Fields encrypted under L2 (plan §6.3). Index/search fields (ids, names, dates, status) stay
 * plaintext so IndexedDB queries keep working — names are therefore NOT protected by L2.
 */
export const OUTBOX_SEALED = ['payload', 'expect', 'preconditions', 'result'] as const
export const ENTITY_SEALED: Record<string, readonly string[]> = {
  customers: ['phone', 'address', 'outstandingBalance', 'advanceBalance', 'notes'],
  products: ['cp'],
}

type Rec = Record<string, unknown>

/** Move `fields` of `target` into one encrypted envelope. No-op under L1. */
export async function sealFields<T extends Rec>(p: Protector, aad: string, target: T, fields: readonly string[]): Promise<T & { _sealed?: Envelope }> {
  if (p.level === 'L1') return target
  const secret: Rec = {}
  const rest: Rec = { ...target }
  for (const f of fields) {
    if (f in rest) {
      secret[f] = rest[f]
      delete rest[f]
    }
  }
  if (Object.keys(secret).length === 0) return rest as T
  return { ...rest, _sealed: await p.seal(secret, aad) } as T & { _sealed?: Envelope }
}

/** Reverse of sealFields. Throws LockedError if the row is sealed and the key is not in memory. */
export async function openFields<T extends Rec>(p: Protector, aad: string, target: T & { _sealed?: Envelope }): Promise<T> {
  const { _sealed, ...rest } = target
  if (!_sealed) return rest as unknown as T
  if (p.level === 'L1' || !p.unlocked) throw new LockedError()
  const secret = await p.open<Rec>(_sealed, aad)
  return { ...rest, ...secret } as unknown as T
}
