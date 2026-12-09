import { vi } from 'vitest'
import { formatBytes, getStorageInfo, levelFor, requestPersistence } from './storage'

describe('storage info', () => {
  it('grades usage', () => {
    expect(levelFor(null)).toBe('ok')
    expect(levelFor(0.5)).toBe('ok')
    expect(levelFor(0.7)).toBe('warn')
    expect(levelFor(0.9)).toBe('critical')
  })

  it('reads usage, quota and persistence', async () => {
    const info = await getStorageInfo({
      storage: { estimate: async () => ({ usage: 80, quota: 100 }), persisted: async () => false },
    })
    expect(info).toMatchObject({ supported: true, persisted: false, ratio: 0.8, level: 'warn' })
  })

  it('degrades gracefully when the API is missing or throws', async () => {
    expect((await getStorageInfo({})).supported).toBe(false)
    const broken = await getStorageInfo({ storage: { estimate: async () => { throw new Error('x') } } })
    expect(broken.supported).toBe(false)
  })

  it('requests persistence without throwing when unsupported or refused', async () => {
    expect(await requestPersistence({})).toBe(false)
    const persist = vi.fn().mockResolvedValue(false)
    expect(await requestPersistence({ storage: { persisted: async () => false, persist } })).toBe(false)
    expect(persist).toHaveBeenCalled()
    expect(await requestPersistence({ storage: { persisted: async () => true, persist } })).toBe(true)
    expect(await requestPersistence({ storage: { persist: async () => { throw new Error('no') } } })).toBe(false)
  })

  it('formats bytes', () => {
    expect(formatBytes(null)).toBe('unknown')
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB')
  })
})
