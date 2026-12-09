import type { SessionRecord } from './types'

type Subject = Pick<SessionRecord, 'tenantRole' | 'systemRole' | 'permissions'>

/** Same rule as the web app and API: tenant super admins bypass permission checks. */
export function isAdmin(s: Subject | null | undefined): boolean {
  return !!s && (s.tenantRole === 'TENANT_SUPER_ADMIN' || s.systemRole === 'SUPER_ADMIN')
}

export function can(s: Subject | null | undefined, key: string): boolean {
  if (!s) return false
  return isAdmin(s) || s.permissions.includes(key)
}

export function canAny(s: Subject | null | undefined, keys: string[]): boolean {
  return keys.some((k) => can(s, k))
}

/** A user with no ":read" on anything sees "No modules assigned". */
export function hasAnyModule(s: Subject | null | undefined): boolean {
  if (!s) return false
  return isAdmin(s) || s.permissions.some((p) => p.endsWith(':read'))
}

/**
 * "Order Booker" is a behaviour, not a role: a non-admin without sales:view_all only sees
 * and edits their own sales (server enforces; the UI uses this to scope what it shows).
 */
export function isOrderBooker(s: Subject | null | undefined): boolean {
  return !!s && !isAdmin(s) && !s.permissions.includes('sales:view_all')
}
