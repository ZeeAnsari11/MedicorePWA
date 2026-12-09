import { useState } from 'react'
import { useSyncStatus } from '@/stores/sync-status'
import { authStore } from './auth-store'

export default function SignOutDialog({ onClose }: { onClose: () => void }) {
  const { pending, needsAttention } = useSyncStatus()
  const unsynced = pending + needsAttention
  const [error, setError] = useState<string | null>(null)

  async function run(keepLocalData: boolean) {
    try {
      await authStore.signOut({ keepLocalData })
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sign-out failed')
    }
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="Sign out" className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 p-4 sm:items-center">
      <div className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-5 text-neutral-900 dark:bg-neutral-900 dark:text-neutral-100">
        <h2 className="text-lg font-semibold">Sign out</h2>
        {unsynced > 0 ? (
          <>
            <p className="text-sm">
              <strong>{unsynced}</strong> change(s) are saved on this device but not confirmed by the server.
              They will not be deleted. Sign in again as the same user to sync them.
            </p>
            <button
              className="min-h-11 w-full rounded-lg bg-teal-700 px-4 font-medium text-white"
              onClick={() => void run(true)}
            >
              Lock &amp; sign out (keep my data)
            </button>
          </>
        ) : (
          <>
            <p className="text-sm">Nothing is waiting to sync. Remove this account's data from the device?</p>
            <button
              className="min-h-11 w-full rounded-lg bg-teal-700 px-4 font-medium text-white"
              onClick={() => void run(false)}
            >
              Sign out &amp; remove local data
            </button>
            <button
              className="min-h-11 w-full rounded-lg border border-neutral-300 px-4 dark:border-neutral-700"
              onClick={() => void run(true)}
            >
              Sign out, keep data on this device
            </button>
          </>
        )}
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <button className="min-h-11 w-full px-4 text-sm text-neutral-600 dark:text-neutral-300" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  )
}
