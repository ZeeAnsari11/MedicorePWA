export type TenantRole = 'TENANT_SUPER_ADMIN' | 'TENANT_USER'
export type SystemRole = 'SUPER_ADMIN'

/** Shape of POST /auth/login and GET /auth/me in the existing Medicore API. */
export type AuthenticatedUser = {
  userId: string
  tenantId: string
  username: string
  tenantRole: TenantRole
  systemRole?: SystemRole
  branchId?: string
  impersonatedBy?: string
}
export type LoginResponse = { accessToken: string; user: AuthenticatedUser }
export type MeResponse = AuthenticatedUser & { permissions: string[]; fullName?: string }

export type BranchLite = { id: string; name: string; code: string; isMain: boolean; isActive: boolean }

/**
 * Non-secret session snapshot kept on the device so the app can resume offline behind the PIN.
 * It never contains the access token. F4 moves it into the per-user encrypted database.
 */
export type SessionRecord = {
  userId: string
  tenantId: string
  username: string
  fullName?: string
  tenantRole: TenantRole
  systemRole?: SystemRole
  branchId?: string
  permissions: string[]
  branches: BranchLite[]
  /** Admins only: 'all' or a branch id. Non-admins are always pinned to their own branch by the server. */
  selectedBranch: string | null
  savedAt: number
}
