import { useEffect, useState } from 'react'
import { NavLink } from 'react-router'
import { useAuth } from '@/auth/auth-store'
import { can, isAdmin } from '@/auth/permissions'
import { useCompanyLogo } from '@/features/shared/company-logo'
import { GROUP_ORDER, ITEM_ORDER, MODULES, type ModuleEntry } from './modules'

/** The sections of the sidebar the signed-in user may open (same permissions and order as the web sidebar). */
export function visibleSections(has: (k: string) => boolean, modules: ModuleEntry[] = MODULES): { group: string; items: ModuleEntry[] }[] {
  const rank = (m: ModuleEntry) => { const i = ITEM_ORDER.indexOf(m.to); return i < 0 ? ITEM_ORDER.length : i }
  return GROUP_ORDER.map((group) => ({ group, items: modules.filter((m) => m.group === group && (!m.anyOf || m.anyOf.some(has))).sort((a, b) => rank(a) - rank(b)) })).filter((s) => s.items.length > 0)
}

/** Slide-out menu with every screen, grouped like the web sidebar. */
export function NavDrawer({ open, onClose, pendingOrders = 0 }: { open: boolean; onClose: () => void; pendingOrders?: number }) {
  const { record } = useAuth()
  const logo = useCompanyLogo()
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open || !record) return null
  const sections = visibleSections((k) => can(record, k))

  return (
    <div className="fixed inset-0 z-40">
      <div aria-hidden className="absolute inset-0 bg-black/50" onClick={onClose} />
      <aside role="dialog" aria-modal="true" aria-label="Menu" className="absolute inset-y-0 left-0 flex w-80 max-w-[85vw] flex-col bg-white shadow-xl dark:bg-neutral-900" style={{ paddingTop: 'var(--safe-top)' }}>
        <div className="flex items-center justify-between px-4 py-3">
          {logo
            ? <img src={logo} alt="Company logo" className="max-h-10 max-w-40 object-contain" />
            : <span className="text-lg font-semibold text-teal-700 dark:text-teal-400">Medicore</span>}
          <button aria-label="Close menu" className="min-h-11 min-w-11 rounded-lg text-xl" onClick={onClose}>×</button>
        </div>
        <nav aria-label="All screens" className="flex-1 overflow-y-auto px-2 pb-4">
          {sections.map(({ group, items }) => {
            const isOpen = group === 'Overview' || !collapsed[group]
            return (
              <div key={group} className="border-t border-neutral-200 py-1 first:border-t-0 dark:border-neutral-800">
                {group !== 'Overview' && <button className="flex min-h-11 w-full items-center justify-between px-2 text-xs font-semibold uppercase tracking-wide text-neutral-500" aria-expanded={isOpen} onClick={() => setCollapsed((c) => ({ ...c, [group]: isOpen }))}>
                  {group}<span aria-hidden>{isOpen ? '⌃' : '⌄'}</span>
                </button>}
                {isOpen && (
                  <ul>
                    {items.map((m) => (
                      <li key={m.to}>
                        <NavLink to={m.to} end onClick={onClose} className={({ isActive }) => `flex min-h-11 items-center rounded-lg px-3 text-sm ${isActive ? 'bg-teal-700 text-white' : ''}`}><span className="min-w-0 flex-1 truncate">{m.label}</span>{m.to === '/sales/process-orders' && pendingOrders > 0 && <span title={`${pendingOrders} pending ${pendingOrders === 1 ? 'order' : 'orders'} to process`} aria-label={`${pendingOrders} pending ${pendingOrders === 1 ? 'order' : 'orders'} to process`} className="ml-2 flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-red-500 px-1.5 text-xs font-medium text-white">{pendingOrders}</span>}</NavLink>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )
          })}
          <div className="border-t border-neutral-200 py-1 dark:border-neutral-800">
            <p className="flex min-h-11 items-center px-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">Workspace</p>
            <NavLink to="/more" end onClick={onClose} className={({ isActive }) => `flex min-h-11 items-center rounded-lg px-3 text-sm ${isActive ? 'bg-teal-700 text-white' : ''}`}>Settings</NavLink>
          </div>
        </nav>
        <div className="border-t border-neutral-200 px-4 py-3 text-sm dark:border-neutral-800" style={{ paddingBottom: 'calc(0.75rem + var(--safe-bottom))' }}>
          <p className="font-medium">{record.fullName ?? record.username}</p>
          <p className="text-xs text-neutral-500">{record.username} · {isAdmin(record) ? 'TENANT_SUPER_ADMIN' : 'TENANT_USER'}</p>
        </div>
      </aside>
    </div>
  )
}
