import { LockedError, Protector, WrongSecretError } from './crypto'

const P = () => new Protector({ level: 'L1' }, { iterations: 1000 })

describe('Protector', () => {
  it('L1 has nothing to lock', () => {
    const p = P()
    expect(p.level).toBe('L1')
    expect(p.unlocked).toBe(true)
  })

  it('round-trips values and uses a fresh IV each time', async () => {
    const p = P()
    await p.enable('482915')
    const a = await p.seal({ x: 1 }, 'row|1')
    const b = await p.seal({ x: 1 }, 'row|1')
    expect(a.iv).not.toBe(b.iv)
    expect(a.ct).not.toBe(b.ct)
    expect(await p.open(a, 'row|1')).toEqual({ x: 1 })
  })

  it('binds ciphertext to its row (AAD): a blob moved to another row fails to open', async () => {
    const p = P()
    await p.enable('482915')
    const env = await p.seal({ x: 1 }, 'row|1')
    await expect(p.open(env, 'row|2')).rejects.toBeTruthy()
  })

  it('detects tampering', async () => {
    const p = P()
    await p.enable('482915')
    const env = await p.seal({ x: 1 }, 'a')
    const bytes = atob(env.ct).split('')
    bytes[0] = String.fromCharCode(bytes[0].charCodeAt(0) ^ 1)
    await expect(p.open({ ...env, ct: btoa(bytes.join('')) }, 'a')).rejects.toBeTruthy()
  })

  it('locks, refuses to read while locked, and unlocks with the right secret only', async () => {
    const p = P()
    const cfg = await p.enable('482915')
    const env = await p.seal({ x: 1 }, 'a')
    p.lock()
    expect(p.unlocked).toBe(false)
    await expect(p.open(env, 'a')).rejects.toBeInstanceOf(LockedError)

    const fresh = new Protector(cfg, { iterations: 1000 })
    await expect(fresh.unlock('000000')).rejects.toBeInstanceOf(WrongSecretError)
    expect(fresh.unlocked).toBe(false)
    await fresh.unlock('482915')
    expect(await fresh.open(env, 'a')).toEqual({ x: 1 })
  })

  it('rewrap changes the secret without invalidating existing ciphertext', async () => {
    const p = P()
    await p.enable('482915')
    const env = await p.seal({ x: 1 }, 'a')
    await expect(p.rewrap('wrong1', '135790')).rejects.toBeInstanceOf(WrongSecretError)
    const cfg = await p.rewrap('482915', '135790')

    const fresh = new Protector(cfg, { iterations: 1000 })
    await expect(fresh.unlock('482915')).rejects.toBeInstanceOf(WrongSecretError)
    await fresh.unlock('135790')
    expect(await fresh.open(env, 'a')).toEqual({ x: 1 })
  })

  it('never exposes the data key as extractable after unlock', async () => {
    const p = P()
    await p.enable('482915')
    const dek = (p as unknown as { dek: CryptoKey }).dek
    expect(dek.extractable).toBe(false)
  })
})
