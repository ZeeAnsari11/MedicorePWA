import { useEffect, useRef, useState } from 'react'
import { inputCls } from '@/components/ui/Modal'

export type BadgeOption = { value: string; label: string; badge?: string | number }

/** A dropdown whose options can carry a small pill (e.g. the stock of a batch), with a tick on the chosen one. */
export function BadgeSelect({ label, value, options, onChange, disabled, placeholder }: { label: string; value: string; options: BadgeOption[]; onChange: (v: string) => void; disabled?: boolean; placeholder?: string }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const current = options.find((o) => o.value === value)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent | TouchEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown); document.addEventListener('touchstart', onDown); document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('touchstart', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  const pill = (b?: string | number) => (b === undefined ? null : <span className="rounded-full bg-teal-50 px-2 py-0.5 text-xs font-medium tabular-nums text-teal-700 dark:bg-teal-900/40 dark:text-teal-300">{b}</span>)

  return (
    <div ref={root} className="relative">
      <span className="block text-xs text-neutral-500">{label}</span>
      <button type="button" role="combobox" aria-label={label} aria-expanded={open} aria-haspopup="listbox" disabled={disabled} onClick={() => setOpen((o) => !o)}
        className={`${inputCls} flex items-center justify-between gap-2 text-left disabled:opacity-60`}>
        <span className="flex min-w-0 items-center gap-2"><span className="truncate">{current?.label ?? placeholder ?? ''}</span>{pill(current?.badge)}</span>
        <span aria-hidden className="text-neutral-400">⌄</span>
      </button>
      {open && (
        <ul role="listbox" aria-label={label} className="absolute left-0 right-0 z-30 mt-1 max-h-60 overflow-y-auto rounded-lg border border-neutral-300 bg-white p-1 shadow-lg dark:border-neutral-700 dark:bg-neutral-900">
          {options.map((o) => (
            <li key={o.value} role="option" aria-selected={o.value === value}>
              <button type="button" className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800" onClick={() => { onChange(o.value); setOpen(false) }}>
                <span aria-hidden className="w-4 text-teal-700">{o.value === value ? '✓' : ''}</span>
                <span className="flex-1 truncate">{o.label}</span>
                {pill(o.badge)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
