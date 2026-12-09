import { useAuth } from '@/auth/auth-store'
import { isAdmin } from '@/auth/permissions'
import type { BranchLite } from '@/auth/types'

/**
 * Branch rules of the web app's create forms (`useBranchField`): branch users are pinned to their own branch; an admin
 * with exactly one active branch is pinned to it; other admins must pick one.
 */
export function useBranchChoice() {
  const { record } = useAuth()
  const admin = isAdmin(record)
  const active: BranchLite[] = (record?.branches ?? []).filter((b) => b.isActive)
  const locked = admin ? (active.length === 1 ? active[0].id : null) : (record?.branchId ?? null)
  return { admin, active, lockedBranchId: locked, defaultBranchId: locked ?? '', canChoose: !locked }
}

/** Admin's branch filter ("Viewing"): a branch id, or null for all. Branch users are always their own branch. */
export function useBranchScope(): string | null {
  const { record } = useAuth()
  if (!record) return null
  const s = isAdmin(record) ? record.selectedBranch : record.branchId
  return !s || s === 'all' ? null : s
}
