import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { inputCls } from './Modal'

export type SearchOption = { value: string; label: string; hint?: string; /** Shown right after the label, e.g. a product's pack size (12's) */ pack?: string; /** A count capsule on the right (e.g. stock): green above 0, red at 0 */ badge?: number }

/**
 * Type-to-find picker for long lists (products, customers). Shows the best matches only, so thousands of rows stay fast
 * on a phone. The chosen option's label is shown in the box; clearing the text clears the choice.
 */
export function SearchSelect({
  label, value, options, onChange, placeholder, disabled, emptyLabel, limit = 30, hintSearchLabel,
}: {
  label: string
  value: string
  options: SearchOption[]
  onChange: (value: string) => void
  placeholder?: string
  disabled?: boolean
  /** Option shown first that clears the choice (e.g. "Walk-in"). */
  emptyLabel?: string
  limit?: number
  /** Adds a checkbox under the box (as on the web): while ticked, the search matches the options' hint (e.g. generic name) only. */
  hintSearchLabel?: string
}) {
  const id = useId()
  const chosen = options.find((o) => o.value === value)
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const [byHint, setByHint] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const keepOpen = useRef(false) // the pointer is on the list's own controls (the generic-name checkbox): a blur then must not close it
  // When the page scrolls the box away (under the top bar or off the bottom), the list goes with it instead of floating over the header.
  useEffect(() => {
    if (!open) return
    const onScroll = (e: Event) => {
      if ((e.target as Element | null)?.closest?.('[role="listbox"]')) return // scrolling the list itself
      const r = inputRef.current?.getBoundingClientRect()
      if (r && (r.bottom < 64 || r.top > window.innerHeight)) setOpen(false)
    }
    window.addEventListener('scroll', onScroll, true)
    return () => window.removeEventListener('scroll', onScroll, true)
  }, [open])
  const shown = open ? text : (chosen?.label ?? '')
  const matches = useMemo(() => {
    const q = text.trim().toLowerCase()
    if (hintSearchLabel) return options.filter((o) => !q || (byHint ? (o.hint ?? '') : `${o.label} ${o.pack ?? ''}`).toLowerCase().includes(q)).slice(0, limit)
    return options.filter((o) => !q || o.label.toLowerCase().includes(q) || (o.hint ?? '').toLowerCase().includes(q) || (o.pack ?? '').toLowerCase().includes(q)).slice(0, limit)
  }, [options, text, limit, byHint, hintSearchLabel])

  return (
    <div className="relative">
      <input
        ref={inputRef}
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        className={inputCls}
        disabled={disabled}
        placeholder={placeholder ?? emptyLabel ?? `Select ${label.toLowerCase()}`}
        value={shown}
        onFocus={(e) => {
          if (keepOpen.current) { setOpen(true); return } // focus handed back after a tick of the generic-name box: keep the typed text and the list
          setText('')
          // A focus the page gives back on its own (after adding a line) keeps the list closed; the user's click, typing or arrow opens it.
          if (e.currentTarget.dataset.quietFocus) delete e.currentTarget.dataset.quietFocus
          else setOpen(true)
        }}
        onClick={() => setOpen(true)}
        onChange={(e) => { setText(e.target.value); setOpen(true); if (!e.target.value && value) onChange('') }}
        onBlur={() => setTimeout(() => { if (!keepOpen.current && document.activeElement !== inputRef.current) setOpen(false) }, 150)}
        onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); else if (e.key === 'ArrowDown') setOpen(true) }}
      />
      {open && (
        <ul id={`${id}-list`} role="listbox" aria-label={`${label} options`} className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-neutral-300 bg-white text-sm shadow-lg dark:border-neutral-700 dark:bg-neutral-900">
          {hintSearchLabel && (
            <li className="sticky top-0 border-b border-neutral-200 bg-white px-3 py-2 dark:border-neutral-700 dark:bg-neutral-900" onMouseDown={(e) => { e.preventDefault(); keepOpen.current = true }} onMouseUp={() => { setTimeout(() => { keepOpen.current = false }, 400) }}>
              <label className="flex min-h-8 items-center gap-2 text-neutral-600 dark:text-neutral-300"><input type="checkbox" checked={byHint} onChange={(e) => { setByHint(e.target.checked); setOpen(true); inputRef.current?.focus() }} /> {hintSearchLabel}</label>
            </li>
          )}
          {emptyLabel && (
            <li role="option" aria-selected={!value} className="cursor-pointer px-3 py-2 hover:bg-neutral-100 dark:hover:bg-neutral-800" onMouseDown={(e) => { e.preventDefault(); onChange(''); setOpen(false) }}>{emptyLabel}</li>
          )}
          {matches.map((o) => (
            <li key={o.value} role="option" aria-selected={o.value === value} className={`cursor-pointer px-3 hover:bg-neutral-100 dark:hover:bg-neutral-800 ${o.badge !== undefined ? 'border-b border-neutral-200 py-1.5 dark:border-neutral-800' : 'py-2'}`} onMouseDown={(e) => { e.preventDefault(); onChange(o.value); setOpen(false) }}>
              {/* Name and pack wrap (never cut off) with the stock capsule at the right; the generic name sits under them, in full. */}
              <span className="flex items-start gap-2">
                <span className="min-w-0 flex-1 break-words">{o.label}{o.pack && <span className="ml-2 text-xs font-bold text-neutral-500">{o.pack}</span>}</span>
                {o.badge !== undefined && <span className={`inline-flex min-w-7 shrink-0 items-center justify-center rounded-full px-2.5 text-xs font-semibold leading-5 ${o.badge > 0 ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' : 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300'}`}>{o.badge}</span>}
              </span>
              {o.hint && <span className="block break-words text-xs leading-snug text-neutral-500">{o.hint}</span>}
            </li>
          ))}
          {matches.length === 0 && <li className="px-3 py-2 text-neutral-500">No matches</li>}
        </ul>
      )}
    </div>
  )
}
