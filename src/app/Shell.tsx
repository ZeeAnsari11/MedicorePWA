import { useState } from 'react'
import { NavLink, Outlet } from 'react-router'
import { Icon } from '@/components/ui/Icon'
import { authStore, useAuth } from '@/auth/auth-store'
import { can } from '@/auth/permissions'
import { primaryNav } from './nav-config'
import { BranchPicker } from './BranchPicker'
import { NavDrawer } from './NavDrawer'
import { Toaster } from '@/components/ui/Toaster'
import { ConnectionChip, SyncChip } from './StatusChips'
import { PwaPrompts } from './PwaPrompts'
import { useSyncRuntime } from '@/sync/runtime'

function SessionBanner() {
  const { phase, sessionExpired, record } = useAuth()
  if (phase !== 'limited') return null
  return (
    <div role="status" className="flex items-center justify-between gap-3 bg-amber-100 px-4 py-2 text-sm text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">
      <span>
        {sessionExpired ? 'Your session expired. ' : 'Working from saved data. '}
        Changes stay on this device until you sign in again{record ? ` as ${record.username}` : ''}.
      </span>
      <button className="shrink-0 rounded-lg bg-amber-700 px-3 py-1.5 text-white" onClick={() => authStore.startReauth()}>
        Sign in
      </button>
    </div>
  )
}

export default function Shell() {
  const { record } = useAuth()
  useSyncRuntime()
  const [menuOpen, setMenuOpen] = useState(false)
  const items = primaryNav.filter((i) => !i.requires || can(record, i.requires))

  return (
    <div className="flex min-h-dvh w-full min-w-0 flex-col overflow-x-clip bg-neutral-50 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
      <header
        className="sticky top-0 z-20 flex items-center justify-between gap-2 border-b border-neutral-200 bg-white/90 px-4 py-3 backdrop-blur dark:border-neutral-800 dark:bg-neutral-900/90"
        style={{ paddingTop: 'calc(0.75rem + var(--safe-top))' }}
      >
        <div className="flex min-w-0 shrink-0 items-center gap-2">
          <button aria-label="Open menu" className="min-h-11 min-w-11 rounded-lg border border-neutral-300 text-lg dark:border-neutral-700" onClick={() => setMenuOpen(true)}>☰</button>
          <span className="hidden text-lg font-semibold text-teal-700 min-[400px]:inline dark:text-teal-400">Medicore</span>
        </div>
        <div className="flex min-w-0 items-center justify-end gap-1.5">
          <BranchPicker />
          <SyncChip />
          <ConnectionChip />
          <button
            aria-label="Lock now"
            className="rounded-full border border-neutral-300 px-2.5 py-1 text-xs dark:border-neutral-700"
            onClick={() => authStore.lock()}
          >
            Lock
          </button>
        </div>
      </header>
      <SessionBanner />
      <NavDrawer open={menuOpen} onClose={() => setMenuOpen(false)} />

      <main className="mx-auto w-full min-w-0 max-w-3xl flex-1 px-4 pb-28 pt-4">
        <Outlet />
      </main>

      <PwaPrompts />
      <Toaster />

      <nav
        aria-label="Primary"
        className="fixed inset-x-0 bottom-0 z-20 border-t border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900"
        style={{ paddingBottom: 'var(--safe-bottom)' }}
      >
        <ul className="mx-auto flex max-w-3xl">
          {items.map((item) => (
            <li key={item.to} className="flex-1">
              <NavLink
                to={item.to}
                end={item.to === '/' || item.to === '/more'}
                className={({ isActive }) =>
                  `flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs ${
                    isActive ? 'text-teal-700 dark:text-teal-400' : 'text-neutral-500'
                  }`
                }
              >
                <Icon name={item.icon} />
                {item.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  )
}
