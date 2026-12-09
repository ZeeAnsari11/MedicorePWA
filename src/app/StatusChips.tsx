import { Link } from 'react-router'
import { useOnline } from '@/hooks/useOnline'
import { useSyncStatus } from '@/stores/sync-status'

export function ConnectionChip() {
  const online = useOnline()
  return (
    <span
      data-testid="conn-chip"
      className={`rounded-full px-2.5 py-1 text-xs font-medium ${
        online
          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
          : 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200'
      }`}
    >
      {online ? 'Online' : 'Offline'}
    </span>
  )
}

/** Saved-on-device vs server-confirmed is never conflated: this counts only unconfirmed work. */
export function SyncChip() {
  const { pending, needsAttention, syncing } = useSyncStatus()
  if (!pending && !needsAttention && !syncing) return null
  const attention = needsAttention > 0
  return (
    <Link
      to="/more/sync"
      data-testid="sync-chip"
      className={`rounded-full px-2.5 py-1 text-xs font-medium ${
        attention
          ? 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300'
          : 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300'
      }`}
    >
      {attention ? `${needsAttention} need attention` : syncing ? 'Syncing…' : `${pending} not confirmed`}
    </Link>
  )
}
