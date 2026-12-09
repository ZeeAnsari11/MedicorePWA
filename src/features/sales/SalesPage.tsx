import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useAuth } from '@/auth/auth-store'
import { can } from '@/auth/permissions'
import { DataNotice } from '@/components/ui/DataNotice'
import { btn, btnPrimary, cardCls, inputCls } from '@/components/ui/Modal'
import { SearchSelect } from '@/components/ui/SearchSelect'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States'
import { useApiQuery } from '@/offline/query'
import type { OutboxOp } from '@/db'
import { useBranchScope } from '../shared/branch'
import type { CustomerRow } from '../customers/api'
import { netOf, remainingOf, type OrderBooker, type PaginatedSales, type Sale } from './api'
import { bodyOf, usePendingOps } from './data'
import { lineTotal } from './lines'
import { SaleDetailDialog } from './SaleDetailDialog'
import { SupplyReportsDialog } from './SupplyReportsDialog'

const PAGE = 25
const money = (n: number) => n.toFixed(2)

const statusClass = (s: string) =>
  s === 'PAID' ? 'bg-teal-100 text-teal-800 dark:bg-teal-900/40 dark:text-teal-200' : s === 'PARTIAL' ? 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100' : 'bg-neutral-200 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300'

/** Sales list: web filters and columns, saved copy offline, and sales made offline shown as pending. */
export default function SalesPage() {
  const { record } = useAuth()
  const [params, setParams] = useSearchParams()
  const [page, setPage] = useState(1)
  const [f, setF] = useState({ customerId: '', orderBookerId: '', paymentStatus: '', returnStatus: '', startDate: '', endDate: '', search: '' })
  const [open, setOpen] = useState<string | null>(params.get('open'))
  const [supplyOpen, setSupplyOpen] = useState(false)
  const scope = useBranchScope()
  const canView = can(record, 'sales:view_all')
  const customers = useApiQuery<CustomerRow[]>('/customers')
  const bookers = useApiQuery<OrderBooker[]>(canView ? '/sales/order-bookers' : null)
  const pendingSales = usePendingOps('sales', 'sales.create')

  const q = useApiQuery<PaginatedSales | Sale[]>('/sales', { page, limit: PAGE, ...f })
  const paged = q.data && !Array.isArray(q.data) ? q.data : undefined
  const items = paged?.items ?? (Array.isArray(q.data) ? q.data : [])
  const totalPages = paged ? Math.max(1, Math.ceil(paged.total / PAGE)) : 1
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
            <p className="font-medium">{(o.payload as { label?: string }).label ?? 'Sale'}</p>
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
        <h1 className="text-xl font-semibold">Sales</h1>
        <div className="flex items-center gap-2">
          {can(record, 'sales:read') && <button className={btn} onClick={() => setSupplyOpen(true)}>Supply reports</button>}
          {can(record, 'sales:create') && <Link className={btnPrimary} to="/sales/new">New Sale</Link>}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <input className={inputCls} type="search" aria-label="Search invoices" placeholder="Search invoice number" value={f.search} onChange={(e) => set({ search: e.target.value })} />
        <SearchSelect label="Customer filter" value={f.customerId} options={customerOptions} onChange={(v) => set({ customerId: v })} emptyLabel="All customers" />
        {canView && (
          <select className={inputCls} aria-label="Order Booker filter" value={f.orderBookerId} onChange={(e) => set({ orderBookerId: e.target.value })}>
            <option value="">All order bookers</option>
            {(bookers.data ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        )}
        <select className={inputCls} aria-label="Payment status filter" value={f.paymentStatus} onChange={(e) => set({ paymentStatus: e.target.value })}>
          <option value="">Any payment status</option><option value="UNPAID">Unpaid</option><option value="PARTIAL">Partial</option><option value="PAID">Paid</option>
        </select>
        <select className={inputCls} aria-label="Return status filter" value={f.returnStatus} onChange={(e) => set({ returnStatus: e.target.value })}>
          <option value="">Any returns</option><option value="ANY">Any return</option><option value="PARTIAL">Partially returned</option><option value="FULL">Fully returned</option>
        </select>
        <div className="flex gap-2">
          <input className={inputCls} type="date" aria-label="From date" value={f.startDate} onChange={(e) => set({ startDate: e.target.value })} />
          <input className={inputCls} type="date" aria-label="To date" value={f.endDate} onChange={(e) => set({ endDate: e.target.value })} />
        </div>
      </div>
      {filtered && <button className={btn} onClick={() => { setF({ customerId: '', orderBookerId: '', paymentStatus: '', returnStatus: '', startDate: '', endDate: '', search: '' }); setPage(1) }}>Clear filters</button>}
      <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />

      {paged?.summary && (
        <dl className="grid grid-cols-3 gap-2 text-center text-sm" data-testid="sales-summary">
          {([['Orders', paged.summary.orders], ['Gross', paged.summary.gross], ['Returned', paged.summary.returned], ['Net', paged.summary.net], ['Paid', paged.summary.paid], ['Remaining', paged.summary.remaining]] as const).map(([k, v]) => (
            <div key={k} className={cardCls}><dt className="text-xs text-neutral-500">{k}</dt><dd className="font-medium tabular-nums">{k === 'Orders' ? v : money(v)}</dd></div>
          ))}
        </dl>
      )}

      {q.error && !q.data ? (
        <ErrorState title="Could not load sales" detail={q.error.message} onRetry={() => void q.refresh()} />
      ) : q.loading && !q.data ? (
        <LoadingState label="Loading sales…" />
      ) : (
        <ul className="space-y-2">
          {!filtered && page === 1 && pendingSales.map(pendingRow)}
          {items.map((s) => (
            <li key={s.id} className={cardCls} data-testid={`sale-${s.id}`}>
              <button className="block w-full text-left" onClick={() => { setOpen(s.id); setParams({ open: s.id }, { replace: true }) }}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium">{s.status === 'PENDING' ? `Order ${s.orderNumber}` : `Inv ${s.invoiceNumber}`} · {s.customerName ?? 'Walk-in'}</p>
                    <p className="text-neutral-500">{new Date(s.saleDate).toLocaleDateString()}{canView ? ` · ${s.orderBookerName}` : ''}</p>
                    <p className="text-neutral-500 tabular-nums">Gross {money(s.grandTotal)}{s.returnedTotal ? ` · Returned ${money(s.returnedTotal)} · Net ${money(netOf(s))}` : ''} · Paid {money(s.amountPaid)} · Remaining {money(remainingOf(s))}</p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className={`rounded-full px-2 py-0.5 text-xs ${statusClass(s.paymentStatus)}`}>{s.status === 'PENDING' ? 'Pending order' : s.paymentStatus}</span>
                    {s.returnStatus === 'PARTIAL' && <span className="text-xs text-neutral-500">Partially returned</span>}
                    {s.returnStatus === 'FULL' && <span className="text-xs text-neutral-500">Fully returned</span>}
                  </div>
                </div>
              </button>
            </li>
          ))}
          {items.length === 0 && pendingSales.length === 0 && <EmptyState title={filtered ? 'No matching sales' : 'No sales yet'} hint={filtered ? 'Try different filters' : undefined} />}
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
