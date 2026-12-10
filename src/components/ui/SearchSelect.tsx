import { useId, useMemo, useState } from 'react'
import { inputCls } from './Modal'

export type SearchOption = { value: string; label: string; hint?: string; /** Shown right after the label, e.g. a product's pack size (12's) */ pack?: string }

/**
 * Type-to-find picker for long lists (products, customers). Shows the best matches only, so thousands of rows stay fast
 * on a phone. The chosen option's label is shown in the box; clearing the text clears the choice.
 */
export function SearchSelect({
  label, value, options, onChange, placeholder, disabled, emptyLabel, limit = 30,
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
}) {
  const id = useId()
  const chosen = options.find((o) => o.value === value)
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const shown = open ? text : (chosen?.label ?? '')
  const matches = useMemo(() => {
    const q = text.trim().toLowerCase()
    return options.filter((o) => !q || o.label.toLowerCase().includes(q) || (o.hint ?? '').toLowerCase().includes(q) || (o.pack ?? '').toLowerCase().includes(q)).slice(0, limit)
  }, [options, text, limit])

  return (
    <div className="relative">
      <input
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        className={inputCls}
        disabled={disabled}
        placeholder={placeholder ?? emptyLabel ?? `Select ${label.toLowerCase()}`}
        value={shown}
        onFocus={() => { setText(''); setOpen(true) }}
        onChange={(e) => { setText(e.target.value); setOpen(true); if (!e.target.value && value) onChange('') }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false) }}
      />
      {open && (
        <ul id={`${id}-list`} role="listbox" aria-label={`${label} options`} className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-neutral-300 bg-white text-sm shadow-lg dark:border-neutral-700 dark:bg-neutral-900">
          {emptyLabel && (
            <li role="option" aria-selected={!value} className="cursor-pointer px-3 py-2 hover:bg-neutral-100 dark:hover:bg-neutral-800" onMouseDown={(e) => { e.preventDefault(); onChange(''); setOpen(false) }}>{emptyLabel}</li>
          )}
          {matches.map((o) => (
            <li key={o.value} role="option" aria-selected={o.value === value} className="cursor-pointer px-3 py-2 hover:bg-neutral-100 dark:hover:bg-neutral-800" onMouseDown={(e) => { e.preventDefault(); onChange(o.value); setOpen(false) }}>
              {o.label}{o.pack && <span className="ml-2 text-xs text-neutral-500">{o.pack}</span>}{o.hint && <span className="ml-2 text-xs text-neutral-500">{o.hint}</span>}
            </li>
          ))}
          {matches.length === 0 && <li className="px-3 py-2 text-neutral-500">No matches</li>}
        </ul>
      )}
    </div>
  )
}
