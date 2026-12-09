import { useState } from 'react'
import { btn, inputCls } from './Modal'

export type MultiOption = { value: string; label: string }

/** A tick list in a collapsible panel: "All X" when everything is ticked, else the count (or the one name). */
export function MultiSelect({ label, allLabel, options, value, onChange, selectAll = true, onCreateNew, createLabel }: { onCreateNew?: () => void; createLabel?: string; label: string; allLabel?: string; options: MultiOption[]; value: string[]; onChange: (next: string[]) => void; selectAll?: boolean }) {
  const [open, setOpen] = useState(false)
  const [term, setTerm] = useState('')
  const ticked = new Set(value)
  const shown = options.filter((o) => o.label.toLowerCase().includes(term.trim().toLowerCase()))
  const summary = value.length === 0 ? (allLabel && !selectAll ? allLabel : `${label}: none`) : allLabel && value.length === options.length ? allLabel : value.length === 1 ? (options.find((o) => o.value === value[0])?.label ?? label) : `${label} (${value.length})`
  const toggle = (v: string) => onChange(ticked.has(v) ? value.filter((x) => x !== v) : [...value, v])
  return (
    <div className="text-sm">
      <button type="button" className={`${inputCls} flex w-full items-center justify-between text-left`} aria-expanded={open} aria-label={label} onClick={() => setOpen(!open)}>
        <span className="truncate">{value.length === 0 && !selectAll && !allLabel ? `All ${label.toLowerCase()}s` : summary}</span><span aria-hidden>{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div className="mt-1 space-y-2 rounded-lg border border-neutral-300 p-2 dark:border-neutral-700">
          {options.length > 8 && <input className={inputCls} type="search" aria-label={`Search ${label}`} placeholder="Search..." value={term} onChange={(e) => setTerm(e.target.value)} />}
          <div className="flex gap-2">
            {selectAll && <button type="button" className={btn} onClick={() => onChange(options.map((o) => o.value))}>Select all</button>}
            <button type="button" className={btn} onClick={() => onChange([])}>Clear</button>
            {onCreateNew && <button type="button" className={btn} onClick={onCreateNew}>+ {createLabel ?? 'Create new'}</button>}
          </div>
          <ul className="max-h-48 space-y-1 overflow-y-auto">
            {shown.map((o) => (
              <li key={o.value}><label className="flex items-center gap-2"><input type="checkbox" checked={ticked.has(o.value)} onChange={() => toggle(o.value)} /> {o.label}</label></li>
            ))}
            {shown.length === 0 && <li className="text-neutral-500">Nothing to pick.</li>}
          </ul>
        </div>
      )}
    </div>
  )
}
