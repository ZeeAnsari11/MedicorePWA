import { useEffect, useSyncExternalStore, type ReactNode } from 'react'
import { btn, cardCls } from './Modal'

/**
 * A page's filters live in one collapsible card, opened by a ☰ button in the page header (next to New Sale, New Purchase and so on)
 * so the list itself stays on screen on a phone. Only one list page is on screen at a time, so the open state is a tiny shared store.
 */
let state = { open: false, count: 0 }
const listeners = new Set<() => void>()
const set = (patch: Partial<typeof state>) => { state = { ...state, ...patch }; listeners.forEach((l) => l()) }
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
const snapshot = () => state

/** The ☰ button for the page header; shows how many filters are on. */
export function FilterToggle() {
  const { open, count } = useSyncExternalStore(subscribe, snapshot)
  return (
    <button type="button" className={`${btn} relative px-3 text-lg leading-none`} aria-label="Filters" aria-expanded={open} onClick={() => set({ open: !open })}>
      <span aria-hidden>☰</span>
      {count > 0 && <span className="absolute -right-1.5 -top-1.5 min-w-5 rounded-full bg-teal-700 px-1 text-center text-xs leading-5 text-white" aria-label={`${count} filters on`}>{count}</span>}
    </button>
  )
}

/** The card with the filters; closed (nothing shown) until the ☰ button is pressed. */
export function FilterPanel({ activeCount = 0, children }: { activeCount?: number; children: ReactNode }) {
  const { open } = useSyncExternalStore(subscribe, snapshot)
  useEffect(() => { set({ count: activeCount }) }, [activeCount])
  useEffect(() => { set({ open: false }); return () => set({ open: false, count: 0 }) }, [])
  return open ? <div className={`${cardCls} space-y-3`}>{children}</div> : null
}
