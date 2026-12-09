export type Role = { id: string; name: string; description?: string; allowedModules: string[]; isActive: boolean }
export type TenantRole = 'TENANT_SUPER_ADMIN' | 'TENANT_USER'
export type UserStatus = 'ACTIVE' | 'INVITED' | 'DISABLED'
export type AdminUser = { id: string; username: string; phone?: string; territory?: string; city: string; address: string; fullName: string; status: UserStatus; tenantRole: TenantRole; roleId?: string; role?: { id: string; name: string } | null; branchId?: string }
export type PermissionAction = { key: string; label: string; menu?: string }
export type PermissionModule = { key: string; label: string; group: string; parent?: string; actions: PermissionAction[] }

export const TENANT_ROLE_LABEL: Record<TenantRole, string> = { TENANT_SUPER_ADMIN: 'Admin', TENANT_USER: 'User' }

/* ---------- menu picker (the role editor's permission tree) ---------- */
export const keyOf = (m: PermissionModule, a: PermissionAction) => `${m.key}:${a.key}`
/** Actions with their own menu (e.g. TP / CP / RP on sale) are not granted by ticking the module. */
export const ownMenus = (m: PermissionModule) => m.actions.filter((a) => a.menu)
export const keysOf = (m: PermissionModule, withOwnMenus: boolean) => m.actions.filter((a) => withOwnMenus || !a.menu).map((a) => keyOf(m, a))
export const isMenuOn = (selected: Set<string>, m: PermissionModule) => selected.has(`${m.key}:read`)

/** Unticking a menu also drops its own-menu actions; ticking adds them only for "Select all menus". */
export function setMenus(value: string[], targets: PermissionModule[], checked: boolean, withOwnMenus = !checked): string[] {
  const next = new Set(value)
  targets.forEach((m) => keysOf(m, withOwnMenus).forEach((k) => (checked ? next.add(k) : next.delete(k))))
  return [...next]
}
export function toggleKey(value: string[], key: string, checked: boolean): string[] {
  const next = new Set(value)
  if (checked) next.add(key)
  else next.delete(key)
  return [...next]
}
export const moduleGroups = (modules: PermissionModule[]) => modules.reduce<string[]>((acc, m) => (acc.includes(m.group) ? acc : [...acc, m.group]), [])

/* ---------- roles ---------- */
export const roleNameProblem = (name: string) => (!name.trim() ? 'Name is required' : name.trim().length < 2 ? 'Name must be at least 2 characters' : null)

/** Only what changed, but always the modules (as the web sends it). */
export function roleUpdate(role: Role, v: { name: string; description: string; allowedModules: string[] }) {
  const dto: { name?: string; description?: string; allowedModules: string[] } = { allowedModules: v.allowedModules }
  if (v.name !== role.name) dto.name = v.name
  if (v.description !== (role.description ?? '')) dto.description = v.description
  return dto
}

/* ---------- users ---------- */
export type UserValues = { username: string; fullName: string; phone: string; city: string; address: string; tenantRole: TenantRole; roleId: string | null; branchId: string }
export function userProblems(v: UserValues, mode: 'create' | 'edit'): Partial<Record<keyof UserValues, string>> {
  const e: Partial<Record<keyof UserValues, string>> = {}
  if (!v.branchId) e.branchId = 'Branch is required'
  if (mode === 'create') {
    if (!v.username) e.username = 'Username is required'
    else if (v.username.length < 3) e.username = 'Username must be at least 3 characters'
    else if (!/^[a-zA-Z0-9._-]+$/.test(v.username)) e.username = 'Only letters, numbers, dots, dashes and underscores'
  }
  if (!v.fullName) e.fullName = 'Full name is required'
  else if (v.fullName.length < 2) e.fullName = 'Name must be at least 2 characters'
  if (!v.city.trim()) e.city = 'City is required'
  if (!v.address.trim()) e.address = 'Address is required'
  return e
}
/** An admin sees every menu, so a role does not apply to them. */
export const effectiveRoleId = (v: Pick<UserValues, 'tenantRole' | 'roleId'>) => (v.tenantRole === 'TENANT_SUPER_ADMIN' ? null : v.roleId)

export function userCreateBody(v: UserValues) {
  return { username: v.username, fullName: v.fullName, phone: v.phone || undefined, city: v.city.trim(), address: v.address.trim(), tenantRole: v.tenantRole, roleId: effectiveRoleId(v) || undefined, branchId: v.branchId }
}
export function userUpdateBody(user: AdminUser, v: UserValues) {
  const dto: Record<string, unknown> = {}
  if (v.fullName !== user.fullName) dto.fullName = v.fullName
  if (v.phone !== (user.phone ?? '')) dto.phone = v.phone
  if (v.city.trim() !== user.city) dto.city = v.city.trim()
  if (v.address.trim() !== user.address) dto.address = v.address.trim()
  if (v.tenantRole !== user.tenantRole) dto.tenantRole = v.tenantRole
  const role = effectiveRoleId(v)
  if (role !== (user.roleId ?? null)) dto.roleId = role
  if (v.branchId !== user.branchId) dto.branchId = v.branchId
  return dto
}
export const matches = (term: string, ...fields: (string | undefined)[]) => { const t = term.trim().toLowerCase(); return !t || fields.some((f) => (f ?? '').toLowerCase().includes(t)) }

/* ---------- permissions catalog ---------- */
export type CatalogPermission = { id: string; key: string; name: string; description?: string; module: string; isSystem: boolean; isActive: boolean }
export type PermissionValues = { key: string; name: string; description: string; module: string }
export function permissionProblems(v: PermissionValues, mode: 'create' | 'edit'): Partial<Record<keyof PermissionValues, string>> {
  const e: Partial<Record<keyof PermissionValues, string>> = {}
  if (mode === 'create') {
    if (!v.key) e.key = 'Key is required'
    else if (!/^[a-z][a-z0-9]*(:[a-z][a-z0-9-]+)+$/.test(v.key)) e.key = 'Key must be like "module:action"'
  }
  if (!v.name) e.name = 'Name is required'
  else if (v.name.length < 2) e.name = 'Name must be at least 2 characters'
  if (!v.module) e.module = 'Module is required'
  else if (v.module.length < 2) e.module = 'Module must be at least 2 characters'
  return e
}
/** Always sends every editable field: the API's partial update clears fields that are left out. */
export const permissionUpdateBody = (v: PermissionValues) => ({ name: v.name, description: v.description, module: v.module })
