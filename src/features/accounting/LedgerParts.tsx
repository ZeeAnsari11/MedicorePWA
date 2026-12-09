import { useState } from 'react'
import { Link } from 'react-router'
import { apiBlob } from '@/api/client'
import { can } from '@/auth/permissions'
import { useAuth } from '@/auth/auth-store'
import { btn, btnPrimary, cardCls, inputCls } from '@/components/ui/Modal'
import { useOnline } from '@/hooks/useOnline'
import { openPdf } from '../sales/openPdf'
import { defaultRange, descriptionParts, documentHref, invoiceHref, PRESETS, type LedgerPage, type LedgerRow, type PartyKind } from './ledger-api'

export const money = (n: number) => n.toFixed(0)

/** Period presets and From / To dates, collapsed behind a Filters button like the web's FilterPanel. */
export function LedgerFilters({ from, to, onChange }: { from: string; to: string; onChange: (patch: { from: string; to: string }) => void }) {
  const [open, setOpen] = useState(false)
  const active = PRESETS.find((p) => { const r = p.range(); return r.from === from && r.to === to })?.key
  const def = defaultRange()
  const isDefault = from === def.from && to === def.to
  return (
    <div className="space-y-2">
      <button className={btn} aria-expanded={open} onClick={() => setOpen(!open)}>Filters{!isDefault ? ' (1)' : ''} {open ? '▲' : '▼'}</button>
      {open && (
        <div className={`${cardCls} space-y-2`}>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Period">
            {PRESETS.map((p) => <button key={p.key} className={active === p.key ? btnPrimary : btn} onClick={() => onChange(p.range())}>{p.label}</button>)}
            {!active && <span className="px-2 text-sm text-neutral-500">Custom range</span>}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-sm text-neutral-500">From<input className={inputCls} type="date" value={from} max={to || undefined} onChange={(e) => onChange({ from: e.target.value, to: to && e.target.value > to ? e.target.value : to })} /></label>
            <label className="text-sm text-neutral-500">To<input className={inputCls} type="date" value={to} min={from || undefined} onChange={(e) => onChange({ from, to: e.target.value })} /></label>
          </div>
          <button className={btn} disabled={isDefault} onClick={() => onChange(def)}>Clear filters</button>
        </div>
      )}
    </div>
  )
}

/** Excel / CSV, Print / PDF and (party ledgers) Statement. The server makes the files, so they need a connection. */
export function LedgerExportButtons({ permission, path, query, baseName, statement, disabled }: { permission?: string; path: string; query: Record<string, string | undefined>; baseName: string; statement?: boolean; disabled?: boolean }) {
  const { record } = useAuth()
  const online = useOnline()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (permission && !can(record, permission)) return null
  const qs = new URLSearchParams(Object.entries(query).filter((e): e is [string, string] => !!e[1])).toString()
  const full = (format: string) => `${path}?${qs ? `${qs}&` : ''}format=${format}`
  const run = async (format: 'csv' | 'pdf' | 'statement') => {
    setOpen(false); setError(null)
    try {
      if (format !== 'csv') return await openPdf(full(format))
      const url = URL.createObjectURL(await apiBlob(full(format)))
      const a = document.createElement('a'); a.href = url; a.download = `${baseName}.csv`; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url)
    } catch (e) { setError((e as Error).message) }
  }
  return (
    <div className="relative">
      <button className={btn} disabled={disabled || !online} aria-expanded={open} onClick={() => setOpen(!open)}>Download Report ▾</button>
      {open && (
        <ul className="absolute right-0 z-20 mt-1 w-44 rounded-lg border border-neutral-300 bg-white py-1 text-sm shadow-md dark:border-neutral-700 dark:bg-neutral-900">
          <li><button className="w-full px-3 py-2 text-left" onClick={() => void run('csv')}>Excel / CSV</button></li>
          <li><button className="w-full px-3 py-2 text-left" onClick={() => void run('pdf')}>Print / PDF</button></li>
          {statement && <li><button className="w-full px-3 py-2 text-left" onClick={() => void run('statement')}>Statement</button></li>}
        </ul>
      )}
      {error && <p role="alert" className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  )
}

/** The ledger rows as cards, with opening / period / closing lines and paging. */
export function LedgerTable({ variant, partyKind, ledger, closingLabel, sortDir, onSortChange, onPageChange, onLimitChange }: {
  variant: 'gl' | 'party'; partyKind?: PartyKind; ledger: LedgerPage; closingLabel: string; sortDir?: 'asc' | 'desc'; onSortChange?: (d: 'asc' | 'desc') => void
  onPageChange: (p: number) => void; onLimitChange: (l: number) => void
}) {
  const pageCount = Math.max(1, Math.ceil(ledger.total / ledger.limit))
  // General ledger over every account: lines carry their account and a net balance would mean nothing.
  const byAccount = variant === 'gl' && ledger.rows.some((r) => r.accountName)
  const link = 'text-teal-700 hover:underline dark:text-teal-300'
  const docCell = (row: LedgerRow) => {
    // A claim's entry is identified by its claim id (BC-4, DC-3), not a journal number; it opens through the Reference.
    if (!row.reference) return row.sourceType === 'BONUS_CLAIM' || row.sourceType === 'DISCOUNT_CLAIM' ? <span>{row.entryNumber}</span> : <Link className={link} to={`/accounting/journal-entries?open=${row.entryId}`}>{row.entryNumber}</Link>
    return <Link className={link} to={documentHref(row.reference)}>{row.reference.number}</Link>
  }
  return (
    <div className="space-y-2">
      {onSortChange && <button className={btn} onClick={() => onSortChange(sortDir === 'asc' ? 'desc' : 'asc')}>Date {sortDir === 'asc' ? '↑ oldest first' : '↓ newest first'}</button>}
      {ledger.page === 1 && !byAccount && <div className={`${cardCls} flex justify-between bg-neutral-50 font-medium dark:bg-neutral-900`}><span>Opening balance</span><span className="tabular-nums">{money(ledger.openingBalance)}</span></div>}
      <ul className="space-y-2">
        {ledger.rows.length === 0 && <li className={`${cardCls} py-6 text-center text-neutral-500`}>No postings in this period.</li>}
        {ledger.rows.map((row, i) => (
          <li key={`${row.entryId}-${i}`} className={cardCls}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-neutral-500">{new Date(row.date).toLocaleDateString()}{variant === 'party' && <span className="ml-2 rounded-full border border-neutral-300 px-2 text-xs dark:border-neutral-600">{row.documentType}</span>}</p>
                <p className="font-medium">{variant === 'party' && <span className="text-neutral-500">{partyKind === 'vendors' ? 'Purchase #' : 'Invoice #'} </span>}{docCell(row)}</p>
                <p className="break-words text-neutral-600 dark:text-neutral-400">
                  {variant === 'gl' ? row.description : descriptionParts(row).map((p, n) => p.invoice ? <Link key={n} className={link} to={invoiceHref(row, p.invoice)}>{p.text}</Link> : p.bold ? <b key={n}>{p.text}</b> : <span key={n}>{p.text}</span>)}
                </p>
                {byAccount && <p className="text-xs text-neutral-500">{row.accountName}</p>}
              </div>
              <div className="shrink-0 text-right tabular-nums">
                {row.debit ? <p>Dr {money(row.debit)}</p> : null}
                {row.credit ? <p>Cr {money(row.credit)}</p> : null}
                {!byAccount && <p className="font-medium">{money(row.runningBalance)}</p>}
              </div>
            </div>
          </li>
        ))}
      </ul>
      <div className={`${cardCls} space-y-1 font-medium`}>
        <div className="flex justify-between"><span>Period totals ({ledger.total} {ledger.total === 1 ? 'row' : 'rows'})</span><span className="tabular-nums">Dr {money(ledger.totalDebit)} · Cr {money(ledger.totalCredit)}</span></div>
        {!byAccount && <div className="flex justify-between font-semibold"><span>{closingLabel}</span><span className="tabular-nums">{money(ledger.closingBalance)}</span></div>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-neutral-500">
        <label className="flex items-center gap-2">Rows per page
          <select className={`${inputCls} w-auto`} aria-label="Rows per page" value={ledger.limit} onChange={(e) => onLimitChange(Number(e.target.value))}>{[25, 50, 100, 200].map((n) => <option key={n} value={n}>{n}</option>)}</select>
        </label>
        <div className="flex items-center gap-2">
          <button className={btn} disabled={ledger.page <= 1} onClick={() => onPageChange(ledger.page - 1)}>Previous</button>
          <span>Page {ledger.page} of {pageCount}</span>
          <button className={btn} disabled={ledger.page >= pageCount} onClick={() => onPageChange(ledger.page + 1)}>Next</button>
        </div>
      </div>
    </div>
  )
}
