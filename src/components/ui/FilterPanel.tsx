import { useState, type ReactNode } from 'react'
import { btn, cardCls } from './Modal'

/**
 * One collapsible card for a page's filters, like the web's FilterPanel: closed it is a single "Filters" bar
 * (with how many are on), open it shows the filters. Keeps the list itself on screen on a phone.
 */
export function FilterPanel({ activeCount = 0, defaultOpen = false, children }: { activeCount?: number; defaultOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div className={`${cardCls} space-y-3`}>
      <button type="button" className={`${btn} flex w-full items-center justify-between`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span>Filters{activeCount > 0 ? ` (${activeCount})` : ''}</span>
        <span aria-hidden>{open ? '▲' : '▼'}</span>
      </button>
      {open && children}
    </div>
  )
}
