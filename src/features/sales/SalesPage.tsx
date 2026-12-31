import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useAuth } from '@/auth/auth-store'
import { can, isAdmin } from '@/auth/permissions'
import { DataNotice } from '@/components/ui/DataNotice'
import { FilterPanel, FilterToggle } from '@/components/ui/FilterPanel'
import { btn, cardCls, inputCls } from '@/components/ui/Modal'
import { OUTSTANDING, PaymentTabs } from '@/components/ui/PaymentTabs'
import { SearchSelect } from '@/components/ui/SearchSelect'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States'
import { moneyAmount, wholeAmount } from '@/lib/money'
import { useOnline } from '@/hooks/useOnline'
import { useApiQuery, usePrefetchNextPage } from '@/offline/query'
import type { OutboxOp } from '@/db'
import { useBranchScope } from '../shared/branch'
import type { CustomerRow } from '../customers/api'
import { netOf, remainingOf, type OrderBooker, type PaginatedSales, type Sale } from './api'
import { bodyOf, usePendingOps } from './data'
import { lineTotal } from './lines'
import { openPdf } from './openPdf'
import { SaleDetailDialog } from './SaleDetailDialog'
import { SupplyReportsDialog } from './SupplyReportsDialog'
import { Select } from '@/components/ui/Select'
import { customerLabel } from '@/lib/customer-label'

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100, 250, 500]
const EMPTY_FILTERS = { customerId: '', orderBookerId: '', paymentStatus: '', returnStatus: '', hasRemarks: '', hasAdvance: '', hasChallan: '', startDate: '', endDate: '', search: '' }
const money = moneyAmount

const statusClass = (s: string) =>
  s === 'PAID' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' : s === 'PARTIAL' ? 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100' : 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300'

/** The filters a PDF report is made for (paging is ignored), as the web builds them. */
const reportQuery = (f: Record<string, string>, branchId: string | null) => new URLSearchParams(Object.entries({ ...(branchId ? { branchId } : {}), ...f }).filter(([, v]) => v)).toString()

/** Sales list: web filters and columns, saved copy offline, and sales made offline shown as pending. */
export default function SalesPage() {
  const { record } = useAuth()
  const online = useOnline()
  const [params, setParams] = useSearchParams()
  const [page, setPage] = useState(1)
  const [f, setF] = useState(EMPTY_FILTERS)
  const [pageSize, setPageSize] = useState(PAGE_SIZE_OPTIONS[0])
  const [reportMenu, setReportMenu] = useState(false)
  const [reportError, setReportError] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(params.get('open'))
  const [supplyOpen, setSupplyOpen] = useState(false)
  const scope = useBranchScope()
  // Only admins see every sale and can filter by order booker; everyone else sees their own (as on the web).
  const canView = isAdmin(record)
  const customers = useApiQuery<CustomerRow[]>('/customers')
  const bookers = useApiQuery<OrderBooker[]>(canView ? '/sales/order-bookers' : null)
  const pendingSales = usePendingOps('sales', 'sales.create')

  const q = useApiQuery<PaginatedSales | Sale[]>('/sales', { page, limit: pageSize, ...f })
  const paged = q.data && !Array.isArray(q.data) ? q.data : undefined
  usePrefetchNextPage('/sales', { page, limit: pageSize, ...f }, page, pageSize, paged?.total)
  // The count beside each payment tab, under the other filters; one invoice is fetched just to read the total.
  const countBase = { ...f, paymentStatus: '', page: 1, limit: 1 }
  const outstandingCount = useApiQuery<PaginatedSales | Sale[]>('/sales', { ...countBase, paymentStatus: OUTSTANDING })
  const paidCount = useApiQuery<PaginatedSales | Sale[]>('/sales', { ...countBase, paymentStatus: 'PAID' })
  const totalOf = (r: typeof outstandingCount) => (r.data && !Array.isArray(r.data) ? r.data.total : undefined)
  const tabCounts = { [OUTSTANDING]: totalOf(outstandingCount), PAID: totalOf(paidCount), '': (totalOf(outstandingCount) ?? 0) + (totalOf(paidCount) ?? 0) }
  const items = paged?.items ?? (Array.isArray(q.data) ? q.data : [])
  const totalPages = paged ? Math.max(1, Math.ceil(paged.total / pageSize)) : 1
  const filtered = Object.values(f).some(Boolean)
  const set = (patch: Partial<typeof f>) => { setF((p) => ({ ...p, ...patch })); setPage(1) }
  const customerOptions = [{ value: 'walkin', label: 'Walk-in customers' }, ...(customers.data ?? []).map((c) => ({ value: c.id, label: c.name, hint: c.phone }))]

  const pendingRow = (o: OutboxOp) => {
    const b = bodyOf<{ items?: { quantity: number; unitPrice: number; discountPercent?: number; taxPercent?: number }[]; customerId?: string; paymentStatus?: string }>(o)
    const total = (b.items ?? []).reduce((s, it) => s + lineTotal(it), 0)
    const bad = o.status === 'rejected' || o.status === 'blocked'
    return (
      <li key={o.opId} className={`${cardCls} border-dashed`} data-testid={`pending-sale-${o.opId}`}>
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-[15px] font-semibold">{(o.payload as { label?: string }).label ?? 'Sale'}</p>
            <p className="text-neutral-500">Invoice number is given by the server when it is sent · estimate {money(total)}</p>
            {o.lastError && <p className="text-red-600 dark:text-red-400">{o.lastError.message} <Link className="underline" to="/more/sync">Sync center</Link></p>}
          </div>
          <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${bad ? 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200' : 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100'}`}>{bad ? 'Needs attention' : 'Pending · not on server'}</span>
        </div>
      </li>
    )
  }

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div><h1 className="text-[22px] font-bold tracking-tight">Sales</h1><p className="text-sm text-neutral-500">Invoices sold to customers</p></div>
        <FilterToggle />
      </div>
      {canView && <div className="flex gap-2">
        <div className="relative flex flex-1 gap-2">
          {canView && <button className={`${btn} flex-1`} aria-expanded={reportMenu} onClick={() => setReportMenu((o) => !o)}>Download Report</button>}
          {canView && reportMenu && (
            <div role="menu" className="absolute right-0 top-full z-20 mt-1 w-48 rounded-lg border border-neutral-300 bg-white p-1 shadow-lg dark:border-neutral-700 dark:bg-neutral-900">
              <button role="menuitem" className="block min-h-11 w-full rounded-md px-3 text-left text-sm hover:bg-neutral-100 disabled:opacity-50 dark:hover:bg-neutral-800" disabled={!online || (paged?.total ?? 0) === 0}
                onClick={() => { setReportMenu(false); setReportError(null); void openPdf(`/sales/report/pdf?${reportQuery(f, scope)}`).catch((e) => setReportError((e as Error).message)) }}>Sales report (PDF)</button>
              {can(record, 'sales:read') && <button role="menuitem" className="block min-h-11 w-full rounded-md px-3 text-left text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800" onClick={() => { setReportMenu(false); setSupplyOpen(true) }}>Supply reports</button>}
            </div>
          )}
        </div>
      </div>}

      <PaymentTabs value={f.paymentStatus} onChange={(v) => set({ paymentStatus: v })} counts={tabCounts} />
      <FilterPanel activeCount={Object.values(f).filter(Boolean).length}>
      <input className={inputCls} type="search" aria-label="Search invoices" placeholder="Search invoice number" value={f.search} onChange={(e) => set({ search: e.target.value })} />
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {canView && <SearchSelect label="Customer filter" value={f.customerId} options={customerOptions} onChange={(v) => set({ customerId: v })} emptyLabel="All customers" />}
        {/* Fixed to the signed-in user when they cannot see everyone's sales: the server only returns their own anyway. */}
        {!canView && <input className={inputCls} value={record?.fullName ?? record?.username ?? ''} disabled readOnly aria-label="Order Booker" />}
        {canView && (
          <Select className={inputCls} aria-label="Order Booker" value={f.orderBookerId} onChange={(e) => set({ orderBookerId: e.target.value })}>
            <option value="">All Order Bookers</option>
            {(bookers.data ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </Select>
        )}
        <Select className={inputCls} aria-label="Payment status" value={f.paymentStatus} onChange={(e) => set({ paymentStatus: e.target.value })}>
          <option value="">All payments</option><option value="OUTSTANDING">OUTSTANDING (unpaid + partial)</option><option value="PAID">PAID</option><option value="PARTIAL">PARTIAL</option><option value="UNPAID">UNPAID</option>
        </Select>
        <Select className={inputCls} aria-label="Return status" value={f.returnStatus} onChange={(e) => set({ returnStatus: e.target.value })}>
          <option value="">All returns</option><option value="ANY">Any return (partial or full)</option><option value="PARTIAL">Partially returned</option><option value="FULL">Fully returned</option>
        </Select>
        <label className="flex min-h-11 items-center gap-2 rounded-lg border border-neutral-300 px-3 text-sm dark:border-neutral-700"><input type="checkbox" aria-label="Have Remarks" checked={f.hasRemarks !== ''} onChange={(e) => set({ hasRemarks: e.target.checked ? 'true' : '' })} /> Have Remarks</label>
        <label className="flex min-h-11 items-center gap-2 rounded-lg border border-neutral-300 px-3 text-sm dark:border-neutral-700"><input type="checkbox" aria-label="Advance" checked={f.hasAdvance !== ''} onChange={(e) => set({ hasAdvance: e.target.checked ? 'true' : '' })} /> Advance</label>
        <label className="flex min-h-11 items-center gap-2 rounded-lg border border-neutral-300 px-3 text-sm dark:border-neutral-700"><input type="checkbox" aria-label="DC" checked={f.hasChallan !== ''} onChange={(e) => set({ hasChallan: e.target.checked ? 'true' : '' })} /> DC</label>
        <div className="flex gap-2">
          <input className={inputCls} type="date" aria-label="From date" value={f.startDate} onChange={(e) => set({ startDate: e.target.value })} />
          <input className={inputCls} type="date" aria-label="To date" value={f.endDate} onChange={(e) => set({ endDate: e.target.value })} />
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button className={btn} disabled={!filtered} onClick={() => { setF(EMPTY_FILTERS); setPage(1) }}>Clear filters</button>
        <label className="flex items-center gap-2 text-sm text-neutral-500">Rows per page
          <Select className={`${inputCls} w-20`} aria-label="Rows per page" value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1) }}>{PAGE_SIZE_OPTIONS.map((n) => <option key={n} value={n}>{n}</option>)}</Select>
        </label>
      </div>
      </FilterPanel>
      {reportError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{reportError}</p>}
      <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />

      {paged?.summary && (
        <dl className="grid grid-cols-3 gap-2.5" data-testid="sales-summary">
          {([['Orders', paged.summary.orders], ['Gross Sale', paged.summary.gross], ['Sale Return', paged.summary.returned], ['Net Sale / Payable', paged.summary.net], ['Paid', paged.summary.paid], ['Remaining Bal', paged.summary.remaining]] as const).map(([k, v]) => (
            <div key={k} className={`${cardCls} !px-3.5 !py-3 ${k === 'Orders' ? '!border-ink-navy !bg-ink-navy text-white' : ''}`}><dt className={`text-[10px] font-semibold uppercase tracking-wider ${k === 'Orders' ? 'text-slate-300' : 'text-neutral-500'}`}>{k}</dt><dd className="mt-1 text-lg font-bold tabular-nums">{k === 'Orders' ? v : wholeAmount(v)}</dd></div>
          ))}
        </dl>
      )}

      {q.error && !q.data ? (
        <ErrorState title="Failed to load sales" detail={q.error.message} onRetry={() => void q.refresh()} />
      ) : q.loading && !q.data ? (
        <LoadingState label="Loading sales…" />
      ) : (
        <ul className="space-y-2">
          {!filtered && page === 1 && pendingSales.map(pendingRow)}
          {items.map((s) => (
            <li key={s.id} className={cardCls} data-testid={`sale-${s.id}`}>
              <button className="block w-full text-left" onClick={() => { setOpen(s.id); setParams({ open: s.id }, { replace: true }) }}>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="mr-0.5 text-[15px] font-semibold">{s.status === 'PENDING' ? `Order ${s.orderNumber}` : s.invoiceNumber}</span>
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${statusClass(s.paymentStatus)}`}>{s.status === 'PENDING' ? 'Pending order' : s.paymentStatus.charAt(0) + s.paymentStatus.slice(1).toLowerCase()}</span>
                    {(s.advanceApplied ?? 0) > 0 && <span className="rounded-full border border-neutral-300 px-2 py-0.5 text-[11px] font-medium" title="Paid partly from the customer's advance">Advance</span>}
                    {s.items.some((i) => i.fromChallan) && <span className="rounded-full border border-neutral-300 px-2 py-0.5 text-[11px] font-medium" title="Has delivery challan items">DC</span>}
                    {s.returnStatus === 'PARTIAL' && <span className="rounded-full border border-neutral-300 px-2 py-0.5 text-[11px] font-medium">Partially returned</span>}
                    {s.returnStatus === 'FULL' && <span className="rounded-full border border-neutral-300 px-2 py-0.5 text-[11px] font-medium">Fully returned</span>}
                  </div>
                  <p className="shrink-0 text-base font-bold tabular-nums">{wholeAmount(netOf(s))}</p>
                </div>
                <div className="mt-1 flex items-end justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs text-neutral-500"><span className="font-bold text-neutral-900 dark:text-neutral-100">{s.customerName ? customerLabel(s.customerName, s.customerTerritory) : 'Walk-in Customer'}</span> · {new Date(s.saleDate).toLocaleDateString()}{canView ? ` · ${s.orderBookerName}` : ''}</p>
                    {s.notes && <p className="mt-0.5 line-clamp-2 text-xs text-neutral-500">Remarks: {s.notes}</p>}
                  </div>
                  <p className="shrink-0 text-xs tabular-nums text-neutral-500">Remaining <span className={`font-semibold ${remainingOf(s) > 0 ? 'text-red-600 dark:text-red-400' : 'text-neutral-700 dark:text-neutral-300'}`}>{wholeAmount(remainingOf(s))}</span></p>
                </div>
                <p className="sr-only tabular-nums">Gross {wholeAmount(s.grandTotal)}{s.returnedTotal ? ` · Returned ${wholeAmount(s.returnedTotal)} · Net ${wholeAmount(netOf(s))}` : ''} · Paid {wholeAmount(s.amountPaid)} · Remaining {wholeAmount(remainingOf(s))}</p>
              </button>
            </li>
          ))}
          {items.length === 0 && pendingSales.length === 0 && <EmptyState title={filtered ? 'No matching sales' : 'No sales yet'} hint={filtered ? 'Try different filters' : 'Create your first invoice to a customer'} />}
        </ul>
      )}
      {paged && totalPages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <button className={btn} disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
          <span>Page {page} of {totalPages}</span>
          <button className={btn} disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Next</button>
        </div>
      )}
      {supplyOpen && <SupplyReportsDialog pageBranchId={scope} canPickBookers={canView} onClose={() => setSupplyOpen(false)} />}
      {open && <SaleDetailDialog saleId={open} onClose={() => { setOpen(null); setParams({}, { replace: true }) }} />}
    </section>
  )
}
