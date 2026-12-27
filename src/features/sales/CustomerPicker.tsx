import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { inputCls } from '@/components/ui/Modal'

export type CustomerOption = { value: string; label: string; place?: string; hint?: string }

const Pin = () => <svg viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z" /><circle cx="12" cy="10" r="2.5" /></svg>
const Place = ({ text }: { text: string }) => <span className="inline-flex max-w-[9rem] shrink-0 items-center gap-1 rounded-full bg-indigo-50 px-2 py-px text-xs font-medium text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300"><Pin /><span className="truncate">{text}</span></span>

/**
 * Customer picker: a button showing the chosen customer and its territory, opening a panel with a search box, the matching
 * customers (name and territory), and "Create new customer" at the end.
 */
export function CustomerPicker({ label = 'Customer', value, options, onChange, emptyLabel, onCreate, createLabel = 'Create new customer', disabled }: {
  label?: string; value: string; options: CustomerOption[]; onChange: (id: string) => void; emptyLabel: string; onCreate?: () => void; createLabel?: string; disabled?: boolean;
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const chosen = options.find((o) => o.value === value)
  const matches = useMemo(() => {
    const q = text.trim().toLowerCase()
    return options.filter((o) => !q || o.label.toLowerCase().includes(q) || (o.hint ?? '').toLowerCase().includes(q) || (o.place ?? '').toLowerCase().includes(q)).slice(0, 60)
  }, [options, text])

  useEffect(() => {
    if (!open) return
    // Bring the whole panel into view so its list is not cut off by the page edge, which made it unscrollable.
    root.current?.scrollIntoView?.({ block: 'nearest' })
    const away = (e: Event) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', away)
    document.addEventListener('touchstart', away)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('touchstart', away) }
  }, [open])

  const pick = (v: string) => { onChange(v); setOpen(false); setText('') }
  const row = 'flex min-h-8 w-full cursor-pointer items-center gap-2 px-3 py-1 text-left text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800'

  return (
    <div ref={root} className="relative">
      <button type="button" role="combobox" aria-label={label} aria-expanded={open} aria-controls={`${id}-list`} aria-haspopup="listbox" disabled={disabled}
        className={`${inputCls} flex w-full items-center gap-2 text-left disabled:opacity-60`} onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false) }}>
        <span className={`min-w-0 flex-1 truncate ${chosen ? '' : 'text-neutral-500'}`}>{chosen?.label ?? emptyLabel}</span>
        {chosen?.place && <Place text={chosen.place} />}
        <svg viewBox="0 0 24 24" className="size-4 shrink-0 text-neutral-400" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M8 9l4-4 4 4M8 15l4 4 4-4" /></svg>
      </button>
      {open && (
        <div className="absolute left-0 z-30 mt-1 w-full min-w-64 overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-lg dark:border-neutral-700 dark:bg-neutral-900">
          <div className="border-b border-neutral-200 p-1.5 dark:border-neutral-700">
            <input autoFocus type="search" aria-label={`Search ${label.toLowerCase()}`} placeholder="Search..." className={`${inputCls} w-full`} value={text} onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false) }} />
          </div>
          <ul id={`${id}-list`} role="listbox" aria-label={`${label} options`} className="max-h-[min(16rem,40vh)] touch-pan-y overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch]">
            {matches.map((o) => {
              const on = o.value === value
              return (
                <li key={o.value || 'none'} role="option" aria-selected={on} aria-label={o.value ? o.label : emptyLabel} className={`${row} ${on ? 'bg-indigo-50 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200' : ''}`} onClick={() => pick(o.value)}>
                  <span aria-hidden className="w-4 shrink-0 text-center text-indigo-600">{on ? '✓' : ''}</span>
                  <span className="min-w-0 flex-1 truncate font-semibold">{o.label}</span>
                  {o.place && <Place text={o.place} />}
                  {!o.place && o.hint && <span className="shrink-0 text-xs text-neutral-500">{o.hint}</span>}
                </li>
              )
            })}
            {matches.length === 0 && <li className="px-3 py-3 text-sm text-neutral-500">No matches</li>}
          </ul>
          {onCreate && <button type="button" className="flex min-h-9 w-full items-center gap-2 border-t border-neutral-200 px-3 text-sm font-medium text-indigo-700 hover:bg-neutral-100 dark:border-neutral-700 dark:text-indigo-300 dark:hover:bg-neutral-800" onClick={() => { setOpen(false); onCreate() }}><span aria-hidden>+</span> {createLabel}</button>}
        </div>
      )}
    </div>
  )
}
