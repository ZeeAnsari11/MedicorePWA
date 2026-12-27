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
import { LicenseBanner } from './LicenseBanner'
import { useSyncRuntime } from '@/sync/runtime'
import { useApiQuery } from '@/offline/query'
import { useRealtime } from '@/features/dashboard/useRealtime'
import { useBranchScope } from '@/features/shared/branch'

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
  useRealtime(useBranchScope()) // keeps every open screen (Pending Orders, badges…) in step with the server without a refresh
  const [menuOpen, setMenuOpen] = useState(false)
  // Orders still waiting to be processed, on any day: the Process Orders badge (as on the web sidebar).
  const pendingOrders = useApiQuery<{ count: number }>(can(record, 'process_orders:read') ? '/sales/orders/count' : null).data?.count ?? 0
  const items = primaryNav.filter((i) => !i.requires || can(record, i.requires))

  return (
    <div className="flex min-h-dvh w-full min-w-0 flex-col overflow-x-clip bg-neutral-50 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
      <header
        className="sticky top-0 z-20 flex items-center justify-between gap-2 bg-ink-navy px-4 py-3 text-white"
        style={{ paddingTop: 'calc(0.75rem + var(--safe-top))' }}
      >
        <div className="flex min-w-0 shrink-0 items-center gap-2.5">
          <button aria-label="Open menu" className="relative min-h-11 min-w-11 rounded-[10px] border border-white/20 text-lg text-indigo-100" onClick={() => setMenuOpen(true)}>☰{pendingOrders > 0 && <span aria-hidden className="absolute -right-1 -top-1 size-3 rounded-full bg-red-500 ring-2 ring-ink-navy" />}</button>
          <svg aria-hidden viewBox="0 0 48 48" className="size-8 shrink-0"><rect width="48" height="48" rx="12" fill="#4F46E5" /><g transform="rotate(-40 24 24)"><rect x="8" y="16" width="32" height="16" rx="8" fill="#fff" /><path d="M24 16h8a8 8 0 010 16h-8z" fill="#C7D2FE" /></g><path d="M11 25h6l3-6 4 11 3-5h9" stroke="#312E81" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <span className="hidden text-lg font-bold tracking-tight min-[400px]:inline">Medicore</span>
        </div>
        <div className="flex min-w-0 items-center justify-end gap-1.5">
          <BranchPicker />
          <SyncChip />
          <ConnectionChip />
          <button
            aria-label="Lock now"
            className="rounded-full border border-white/25 px-2.5 py-1 text-xs text-indigo-100"
            onClick={() => authStore.lock()}
          >
            Lock
          </button>
        </div>
      </header>
      <SessionBanner />
      <NavDrawer open={menuOpen} onClose={() => setMenuOpen(false)} pendingOrders={pendingOrders} />

      <main className="mx-auto w-full min-w-0 max-w-3xl flex-1 px-4 pb-28 pt-4">
        <div className="mb-3 empty:hidden"><LicenseBanner /></div>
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
              {item.fab ? (
                <NavLink to={item.to} end aria-label={item.label} className="flex min-h-14 flex-col items-center justify-center">
                  <span className="-mt-5 flex size-12 items-center justify-center rounded-full bg-teal-700 text-white shadow-lg shadow-indigo-600/40"><Icon name={item.icon} className="h-6 w-6" /></span>
                </NavLink>
              ) : (
                <NavLink
                  to={item.to}
                  end={item.to === '/' || item.to === '/more'}
                  className={({ isActive }) =>
                    `flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                      isActive ? 'text-teal-700 dark:text-teal-400' : 'text-neutral-500'
                    }`
                  }
                >
                  <Icon name={item.icon} />
                  {item.label}
                </NavLink>
              )}
            </li>
          ))}
        </ul>
      </nav>
    </div>
  )
}
