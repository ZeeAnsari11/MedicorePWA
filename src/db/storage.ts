import { useCallback, useEffect, useState } from 'react'

/**
 * Browser storage is best-effort: without persistence the browser may evict IndexedDB under pressure
 * (iOS Safari also purges script-writable storage of sites unused for ~7 days unless installed).
 * We ask for persistence, show usage, and warn before the quota is hit. Nothing here deletes data.
 */
export type StorageLevel = 'ok' | 'warn' | 'critical'
export type StorageInfo = {
  supported: boolean
  /** true/false when known, null when the browser does not say. */
  persisted: boolean | null
  usage: number | null
  quota: number | null
  ratio: number | null
  level: StorageLevel
}

export const WARN_AT = 0.7
export const CRITICAL_AT = 0.9

export function levelFor(ratio: number | null): StorageLevel {
  if (ratio === null) return 'ok'
  if (ratio >= CRITICAL_AT) return 'critical'
  if (ratio >= WARN_AT) return 'warn'
  return 'ok'
}

export function formatBytes(n: number | null): string {
  if (n === null) return 'unknown'
  if (n < 1024) return `${n} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let v = n / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`
}

type StorageLike = Partial<Pick<StorageManager, 'persisted' | 'persist' | 'estimate'>>
const storageOf = (nav: { storage?: StorageLike }): StorageLike | undefined => nav.storage

export async function getStorageInfo(nav: { storage?: StorageLike } = navigator): Promise<StorageInfo> {
  const s = storageOf(nav)
  if (!s?.estimate) return { supported: false, persisted: null, usage: null, quota: null, ratio: null, level: 'ok' }
  try {
    const [est, persisted] = await Promise.all([s.estimate(), s.persisted ? s.persisted() : Promise.resolve(null)])
    const usage = est.usage ?? null
    const quota = est.quota ?? null
    const ratio = usage !== null && quota ? usage / quota : null
    return { supported: true, persisted, usage, quota, ratio, level: levelFor(ratio) }
  } catch {
    return { supported: false, persisted: null, usage: null, quota: null, ratio: null, level: 'ok' }
  }
}

/** Best effort: Chromium decides silently, Firefox may prompt, Safari may refuse. Never throws. */
export async function requestPersistence(nav: { storage?: StorageLike } = navigator): Promise<boolean> {
  const s = storageOf(nav)
  if (!s?.persist) return false
  try {
    if (s.persisted && (await s.persisted())) return true
    return await s.persist()
  } catch {
    return false
  }
}

export function useStorageInfo() {
  const [info, setInfo] = useState<StorageInfo | null>(null)
  const refresh = useCallback(async () => setInfo(await getStorageInfo()), [])
  useEffect(() => {
    let alive = true
    void getStorageInfo().then((i) => {
      if (alive) setInfo(i)
    })
    return () => {
      alive = false
    }
  }, [])
  const persist = useCallback(async () => {
    await requestPersistence()
    await refresh()
  }, [refresh])
  return { info, refresh, persist }
}
