import { readPref, writePref } from '@/lib/safe-storage'

/**
 * Tiny non-secret pointer to the account whose database is on this device, so the app can find it
 * (and show whose PIN to ask for) before anything is unlocked. Business data never lives here.
 */
const KEY = 'medicore.device.v1'

export type DeviceAccount = { dbName: string; tenantId: string; userId: string; username: string }

export function readRegistry(): DeviceAccount | null {
  const raw = readPref(KEY)
  if (!raw) return null
  try {
    const a = JSON.parse(raw) as DeviceAccount
    return a && a.dbName && a.userId && a.tenantId ? a : null
  } catch {
    return null
  }
}

export function writeRegistry(a: DeviceAccount): void {
  writePref(KEY, JSON.stringify(a))
}

export function clearRegistry(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* nothing to clear */
  }
}
