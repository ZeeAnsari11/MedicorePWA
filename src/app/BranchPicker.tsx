import { authStore, useAuth } from '@/auth/auth-store'
import { isAdmin } from '@/auth/permissions'

/** Admin's "Viewing" branch selector (web topbar). Hidden for branch users and admins with a single branch. */
export function BranchPicker() {
  const { record } = useAuth()
  const active = (record?.branches ?? []).filter((b) => b.isActive)
  if (!record || !isAdmin(record) || active.length < 2) return null
  return (
    <select
      aria-label="Viewing branch"
      className="min-w-0 max-w-[7rem] truncate rounded-full border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-900"
      value={record.selectedBranch ?? 'all'}
      onChange={(e) => authStore.setBranch(e.target.value)}
    >
      <option value="all">All branches</option>
      {active.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
    </select>
  )
}
