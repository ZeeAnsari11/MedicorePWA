import { authStore, useAuth } from '@/auth/auth-store'
import { isAdmin } from '@/auth/permissions'
import { Select } from '@/components/ui/Select'

/** Admin's "Viewing" branch selector (web topbar). Hidden for branch users and admins with a single branch. */
export function BranchPicker() {
  const { record } = useAuth()
  const active = (record?.branches ?? []).filter((b) => b.isActive)
  if (!record || !isAdmin(record) || active.length < 2) return null
  return (
    <Select
      aria-label="Viewing branch"
      className="min-w-0 max-w-[7rem] truncate rounded-full border border-white/25 bg-white/10 px-2 py-1 text-xs text-white [&>option]:text-neutral-900"
      value={record.selectedBranch ?? 'all'}
      onChange={(e) => authStore.setBranch(e.target.value)}
    >
      <option value="all">All branches</option>
      {active.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
    </Select>
  )
}
