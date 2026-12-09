import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { authStore, useAuth } from '@/auth/auth-store'
import { isAdmin } from '@/auth/permissions'
import SignOutDialog from '@/auth/SignOutDialog'
import { useOnline } from '@/hooks/useOnline'
import { formatBytes, useStorageInfo } from '@/db/storage'
import { useTheme, type ThemePref } from '@/hooks/useTheme'
import { useSyncStatus } from '@/stores/sync-status'
import { MODULES } from '@/app/modules'
import { can } from '@/auth/permissions'
import { checkApiHealth, type ApiHealth } from '@/lib/api-health'

const themes: ThemePref[] = ['system', 'light', 'dark']
const card = 'rounded-lg border border-neutral-300 p-3 text-sm dark:border-neutral-700'

export default function MorePage() {
  const { pref, setPref } = useTheme()
  const { record } = useAuth()
  const online = useOnline()
  const [health, setHealth] = useState<ApiHealth | null>(null)
  const [signingOut, setSigningOut] = useState(false)
  const { info: storage, persist } = useStorageInfo()
  const { pending, needsAttention } = useSyncStatus()

  useEffect(() => {
    const ctrl = new AbortController()
    void checkApiHealth(ctrl.signal).then(setHealth)
    return () => ctrl.abort()
  }, [online])

  const admin = isAdmin(record)
  const activeBranches = record?.branches.filter((b) => b.isActive) ?? []

  return (
    <section className="space-y-6">
      <h1 className="text-xl font-semibold">More</h1>

      {record && (
        <div>
          <h2 className="mb-2 text-sm font-medium text-neutral-500">Account</h2>
          <div className={`${card} space-y-1`}>
            <p className="font-medium">{record.fullName ?? record.username}</p>
            <p className="text-neutral-500">
              {record.username} · {admin ? 'Administrator' : 'User'}
            </p>
          </div>
          {admin && activeBranches.length > 1 && (
            <label className="mt-3 block text-sm">
              Branch
              <select
                className="mt-1 min-h-11 w-full rounded-lg border border-neutral-300 bg-white px-3 dark:border-neutral-700 dark:bg-neutral-950"
                value={record.selectedBranch ?? 'all'}
                onChange={(e) => authStore.setBranch(e.target.value)}
              >
                <option value="all">All branches</option>
                {activeBranches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="mt-3 flex gap-2">
            <button className="min-h-11 flex-1 rounded-lg border border-neutral-300 text-sm dark:border-neutral-700" onClick={() => authStore.lock()}>
              Lock now
            </button>
            <button className="min-h-11 flex-1 rounded-lg bg-neutral-900 text-sm text-white dark:bg-neutral-100 dark:text-neutral-900" onClick={() => setSigningOut(true)}>
              Sign out
            </button>
          </div>
        </div>
      )}

      <div>
        <h2 className="mb-2 text-sm font-medium text-neutral-500">Appearance</h2>
        <div role="radiogroup" aria-label="Theme" className="flex gap-2">
          {themes.map((t) => (
            <button
              key={t}
              role="radio"
              aria-checked={pref === t}
              onClick={() => setPref(t)}
              className={`min-h-11 flex-1 rounded-lg border px-3 text-sm capitalize ${
                pref === t
                  ? 'border-teal-600 bg-teal-50 text-teal-800 dark:bg-teal-900/30 dark:text-teal-200'
                  : 'border-neutral-300 dark:border-neutral-700'
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {record && (
        <div data-testid="modules-menu" className="space-y-3">
          {[...new Set(MODULES.map((m) => m.group))].map((g) => {
            const items = MODULES.filter((m) => m.group === g && (!m.anyOf || m.anyOf.some((k) => can(record, k))))
            return items.length === 0 ? null : (
              <div key={g}>
                <h2 className="mb-2 text-sm font-medium text-neutral-500">{g}</h2>
                <ul className="grid grid-cols-2 gap-2">
                  {items.map((m) => (
                    <li key={m.to}>
                      <Link to={m.to} className={`block ${card} ${m.built ? '' : 'text-neutral-500'}`}>
                        {m.label}
                        {!m.built && <span className="ml-1 text-xs">· soon</span>}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
        </div>
      )}

      <div>
        <h2 className="mb-2 text-sm font-medium text-neutral-500">Sync</h2>
        <Link to="/more/sync" className={`block ${card}`}>
          Sync center — pending, failed and history
        </Link>
      </div>

      {storage?.supported && (
        <div>
          <h2 className="mb-2 text-sm font-medium text-neutral-500">Device storage</h2>
          <div className={`${card} space-y-2`} data-testid="storage-card">
            <p>
              {formatBytes(storage.usage)} used of {formatBytes(storage.quota)}
            </p>
            <p className="text-neutral-500">
              {storage.persisted ? 'Protected from automatic clean-up.' : 'The browser may clear this data if the device runs low on space.'}
            </p>
            {storage.level !== 'ok' && (
              <p role="alert" className="text-amber-700 dark:text-amber-300">
                {storage.level === 'critical' ? 'Storage is almost full.' : 'Storage is filling up.'} Free some space on the device. Nothing has been deleted.
              </p>
            )}
            {storage.persisted === false && (
              <button className="min-h-11 w-full rounded-lg border border-neutral-300 dark:border-neutral-700" onClick={() => void persist()}>
                Keep my data on this device
              </button>
            )}
            {storage.persisted === false && pending + needsAttention > 0 && (
              <p role="alert" className="text-red-600 dark:text-red-400">
                You have unconfirmed changes and storage is not protected. Connect and sync soon.
              </p>
            )}
          </div>
        </div>
      )}

      <div>
        <h2 className="mb-2 text-sm font-medium text-neutral-500">Diagnostics</h2>
        <ul className="space-y-1 text-sm">
          <li data-testid="net">Network: {online ? 'online' : 'offline'}</li>
          <li data-testid="api">
            API: {health === null ? 'checking…' : health.ok ? 'reachable' : `unreachable (${health.reason})`}
          </li>
        </ul>
      </div>

      {signingOut && <SignOutDialog onClose={() => setSigningOut(false)} />}
    </section>
  )
}
