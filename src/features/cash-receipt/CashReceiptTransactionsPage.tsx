import { roundMoney, wholeAmount } from '@/lib/money'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useAuth } from '@/auth/auth-store'
import { can } from '@/auth/permissions'
import { FilterPanel, FilterToggle } from '@/components/ui/FilterPanel'
import { DataNotice } from '@/components/ui/DataNotice'
import { btn, btnPrimary, cardCls, inputCls } from '@/components/ui/Modal'
import { ReportButton } from '@/components/ui/ReportButton'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States'
import { useApiQuery } from '@/offline/query'
import { useBranchScope } from '../shared/branch'
import { KIND_TEXT, RECEIPT_KIND, summaryOf, type CashTransactionSummary, type PaginatedTransactions, type PaymentSummary, type ReceiptKind } from './api'
import { Select } from '@/components/ui/Select'

const PAGE_SIZE_OPTIONS = [10, 20, 50, 100]
const money = wholeAmount
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB')

/** Saved cash receipts (or bulk purchase receipts): open one to view or edit it. */
export default function CashReceiptTransactionsPage() {
  const { record } = useAuth()
  const nav = useNavigate()
  const scope = useBranchScope()
  const [kind, setKind] = useState<ReceiptKind>(can(record, 'cash_receipt:read') ? 'sale' : 'purchase')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const text = KIND_TEXT[kind]
  useEffect(() => { const t = setTimeout(() => setSearch(input.trim()), 300); return () => clearTimeout(t) }, [input])
  useEffect(() => setPage(1), [startDate, endDate, search, kind, pageSize])

  const q = useApiQuery<PaginatedTransactions | { items: PaymentSummary[]; total: number; page: number; limit: number }>(RECEIPT_KIND[kind].root, {
    page, limit: pageSize, q: search || undefined, startDate: startDate || undefined, endDate: endDate || undefined, ...(scope ? { branchId: scope } : {}),
  })
  const items = useMemo<CashTransactionSummary[]>(() => (q.data?.items ?? []).map((t) => ('vendors' in t ? summaryOf(t as PaymentSummary) : (t as CashTransactionSummary))), [q.data])
  const total = q.data?.total ?? 0
  const filtered = !!(startDate || endDate || search)
  const pages = Math.max(Math.ceil(total / pageSize), 1)

  return (
    <section className="space-y-4">
      <Link className="inline-block text-sm text-teal-700 underline-offset-4 hover:underline dark:text-teal-300" to="/sales/cash-receipt">← Back to Receipts & Payments</Link>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">{text.listTitle}</h1>
          <p className="text-sm text-neutral-500">{kind === 'purchase' ? 'Saved vendor payments. Open one to view or edit it' : 'Saved cash receipts. Open one to view or edit it'}</p>
        </div>
        <FilterToggle />
      </div>
      <div className="flex gap-2">
        <div className="flex flex-1 flex-wrap gap-2 [&>*]:flex-1">
          <ReportButton title={kind === 'purchase' ? 'Vendor Payments Logs' : 'Cash Receipts Logs'} subtitle={`Page ${page}${filtered ? ' · filtered' : ''}`}
            rows={items.map((t) => ({ [kind === 'purchase' ? 'CP Transaction #' : 'CR Transaction #']: t.transactionNumber, Date: new Date(t.date).toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' }), [kind === 'purchase' ? 'Vendors' : 'Customers']: t.customers.join(', '), Entries: t.count, Total: roundMoney(t.total) }))} />
          <Link className={btnPrimary} to="/sales/cash-receipt">{text.newLabel}</Link>
        </div>
      </div>
      <div className="inline-flex rounded-lg border border-neutral-300 p-0.5 dark:border-neutral-700" role="group" aria-label="Transaction type">
        {(['sale', 'purchase'] as const).map((k) => (
          <button key={k} type="button" aria-pressed={kind === k} className={`rounded-md px-3 py-1.5 text-sm disabled:opacity-50 ${kind === k ? 'bg-teal-700 text-white' : ''}`} disabled={!can(record, `${RECEIPT_KIND[k].permission}:read`)} onClick={() => setKind(k)}>{k === 'sale' ? 'Sales' : 'Purchase'}</button>
        ))}
      </div>
      <FilterPanel activeCount={(startDate || endDate ? 1 : 0)}>
      <div className="grid grid-cols-2 gap-2">
        <input className={`${inputCls} col-span-2`} type="search" aria-label="Search transactions" placeholder={`Search by ${RECEIPT_KIND[kind].prefix}0001, ${text.party.toLowerCase()} or invoice #...`} value={input} onChange={(e) => setInput(e.target.value)} />
        <input className={inputCls} type="date" aria-label="From date" value={startDate} max={endDate || undefined} onChange={(e) => { setStartDate(e.target.value); if (endDate && e.target.value > endDate) setEndDate(e.target.value) }} />
        <input className={inputCls} type="date" aria-label="To date" value={endDate} min={startDate || undefined} onChange={(e) => setEndDate(e.target.value)} />
        <button className={`${btn} col-span-2`} disabled={!filtered} onClick={() => { setStartDate(''); setEndDate(''); setInput('') }}>Clear filters</button>
      </div>
      </FilterPanel>
      <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />
      {q.error && !q.data ? <ErrorState title="Failed to load transactions" detail={q.error.message} onRetry={() => void q.refresh()} />
        : q.loading && !q.data ? <LoadingState />
        : total === 0 && !filtered ? <EmptyState title="No transactions yet" hint={`Every saved ${kind === 'purchase' ? 'purchase receipt' : 'cash receipt'} gets a number like ${RECEIPT_KIND[kind].prefix}0001.`} />
        : (
          <>
            <ul className="space-y-2">
              {items.map((t) => (
                <li key={t.id} className={cardCls}>
                  <button className="block w-full text-left" onClick={() => nav(`/sales/cash-receipt?transaction=${encodeURIComponent(t.transactionNumber)}`)}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium text-teal-700 dark:text-teal-300">{t.transactionNumber}</p>
                        <p className="text-neutral-500">{fmtDate(t.date)} · {t.count} {t.count === 1 ? 'entry' : 'entries'}</p>
                        <p className="truncate">{t.customers.length <= 2 ? t.customers.join(', ') : `${t.customers.slice(0, 2).join(', ')} +${t.customers.length - 2}`}</p>
                        {t.editedAt && <p className="text-xs text-neutral-500">Last edited {fmtDate(t.editedAt)} · v{t.version}</p>}
                      </div>
                      <b className="tabular-nums">{money(t.total)}</b>
                    </div>
                  </button>
                </li>
              ))}
              {items.length === 0 && <EmptyState title="No transactions match the current filters." />}
            </ul>
            <label className="flex items-center justify-end gap-2 text-sm text-neutral-500">Rows per page
              <Select className={`${inputCls} w-20`} aria-label="Rows per page" value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))}>{PAGE_SIZE_OPTIONS.map((n) => <option key={n} value={n}>{n}</option>)}</Select>
            </label>
            <div className="flex items-center justify-between text-sm">
              <button className={btn} disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
              <span className="text-neutral-500">Page {page} of {pages} · {total}</span>
              <button className={btn} disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
            </div>
          </>
        )}
    </section>
  )
}
