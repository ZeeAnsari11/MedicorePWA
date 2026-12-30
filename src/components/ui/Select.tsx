import { Children, isValidElement, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

type Opt = { value: string; label: string; disabled?: boolean }
type Change = { target: { value: string }; currentTarget: { value: string } }

/** Reads the `<option>` children (also inside fragments, arrays and conditions) the way a native select does. */
function readOptions(children: ReactNode, out: Opt[] = []): Opt[] {
  Children.forEach(children, (c) => {
    if (!isValidElement(c)) return
    const el = c as ReactElement<{ value?: string | number; disabled?: boolean; children?: ReactNode }>
    if (el.type === 'option') {
      const label = Children.toArray(el.props.children).join('')
      out.push({ value: el.props.value !== undefined ? String(el.props.value) : label, label, disabled: el.props.disabled })
    } else if (el.props?.children) readOptions(el.props.children, out)
  })
  return out
}

/**
 * Drop-in for a native `<select>` (same value / onChange / `<option>` children). The list opens as a panel placed under the
 * field and kept there, because the browser's own dropdown can open far from the field inside a scrolling dialog on a phone.
 */
export function Select({ value: raw = '', onChange, className = '', disabled, children, title, footer, searchLabel, ...aria }: {
  value?: string | number; onChange?: (e: Change) => void; className?: string; disabled?: boolean; children?: ReactNode; title?: string; 'aria-label'?: string
  /** An action at the end of the list, e.g. "Create new city". */
  footer?: { label: string; onClick: () => void }; searchLabel?: string
}) {
  const value = String(raw)
  const id = useId()
  const options = useMemo(() => readOptions(children), [children])
  const chosen = options.find((o) => o.value === value)
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [box, setBox] = useState<{ left: number; width: number; top?: number; bottom?: number; max: number } | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const searchable = options.length > 8 || !!footer
  const shown = searchable && text.trim() ? options.filter((o) => o.label.toLowerCase().includes(text.trim().toLowerCase())) : options

  const place = () => {
    const r = trigger.current?.getBoundingClientRect()
    if (!r) return
    const below = window.innerHeight - r.bottom - 8, above = r.top - 8
    const up = below < 200 && above > below
    setBox({ left: r.left, width: Math.max(r.width, 180), ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }), max: Math.min(320, Math.max(120, up ? above : below)) })
  }
  useLayoutEffect(() => { if (open) place() }, [open])
  useEffect(() => {
    if (!open) return
    const away = (e: Event) => { const t = e.target as Node; if (!panel.current?.contains(t) && !trigger.current?.contains(t)) setOpen(false) }
    // The search box's on-screen keyboard resizes and scrolls the page as the list opens; that must not close it (it flickered shut on phones).
    const typing = () => !!panel.current?.contains(document.activeElement) && document.activeElement instanceof HTMLInputElement
    const width = window.innerWidth
    const move = (e: Event) => {
      if (panel.current?.contains(e.target as Node)) return
      if (typing() || (e.type === 'resize' && window.innerWidth === width)) { place(); return }
      setOpen(false)
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('touchstart', away)
    window.addEventListener('scroll', move, true)
    window.addEventListener('resize', move)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('touchstart', away); window.removeEventListener('scroll', move, true); window.removeEventListener('resize', move) }
  }, [open])

  const pick = (o: Opt) => {
    if (o.disabled) return
    setOpen(false); setText('')
    if (o.value !== value) onChange?.({ target: { value: o.value }, currentTarget: { value: o.value } })
    trigger.current?.focus()
  }

  return (
    <>
      <button ref={trigger} type="button" role="combobox" aria-expanded={open} aria-haspopup="listbox" aria-controls={`${id}-list`} {...aria} title={title} disabled={disabled}
        className={`${className} flex items-center gap-2 text-left disabled:opacity-60`} data-value={value}
        onClick={() => setOpen((o) => !o)} onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false) }}>
        <span className={`min-w-0 flex-1 truncate ${chosen && chosen.value !== '' ? '' : 'text-neutral-500'}`}>{chosen?.label ?? ''}</span>
        <svg viewBox="0 0 24 24" className="size-4 shrink-0 text-neutral-400" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && box && createPortal(
        <div ref={panel} style={{ position: 'fixed', left: box.left, width: box.width, top: box.top, bottom: box.bottom, maxHeight: box.max }}
          className="z-[60] flex flex-col overflow-hidden rounded-xl border border-neutral-200 bg-white text-sm text-neutral-900 shadow-lg dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100">
          {searchable && <div className="border-b border-neutral-200 p-1.5 dark:border-neutral-700"><input autoFocus type="search" aria-label={searchLabel ?? 'Search options'} placeholder={searchLabel ?? 'Search...'} className="w-full rounded-[10px] border border-neutral-300 bg-white px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-950" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false) }} /></div>}
          <ul id={`${id}-list`} role="listbox" aria-label={aria['aria-label'] ? `${aria['aria-label']} options` : 'Options'} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {shown.map((o) => (
              <li key={o.value} role="option" aria-selected={o.value === value} aria-label={o.label || undefined} aria-disabled={o.disabled} data-value={o.value}
                className={`flex min-h-9 w-full cursor-pointer items-center gap-2 px-3 py-1.5 hover:bg-neutral-100 dark:hover:bg-neutral-800 ${o.value === value ? 'bg-indigo-50 font-semibold text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200' : ''} ${o.disabled ? 'opacity-50' : ''}`}
                onClick={(e) => { e.preventDefault(); pick(o) }}>
                <span aria-hidden className="w-4 shrink-0 text-center text-indigo-600">{o.value === value ? '✓' : ''}</span>
                <span className="min-w-0 flex-1 truncate">{o.label || '—'}</span>
              </li>
            ))}
            {shown.length === 0 && <li className="px-3 py-3 text-neutral-500">No matches</li>}
          </ul>
          {footer && <button type="button" className="flex min-h-9 w-full items-center gap-2 border-t border-neutral-200 px-3 text-sm font-medium text-indigo-700 hover:bg-neutral-100 dark:border-neutral-700 dark:text-indigo-300 dark:hover:bg-neutral-800" onClick={() => { setOpen(false); footer.onClick() }}><span aria-hidden>+</span> {footer.label}</button>}
        </div>, document.body)}
    </>
  )
}
