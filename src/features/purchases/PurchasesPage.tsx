import { wholeAmount } from '@/lib/money'
import { useState } from 'react'
import { apiFetch } from '@/api/client'
import { ReportButton } from '@/components/ui/ReportButton'
import { type ReportRow } from '@/lib/report-export'
import { Link, useSearchParams } from 'react-router'
import { useAuth } from '@/auth/auth-store'
import { can } from '@/auth/permissions'
import { DataNotice } from '@/components/ui/DataNotice'
import { FilterPanel, FilterToggle } from '@/components/ui/FilterPanel'
import { btn, btnPrimary, cardCls, inputCls } from '@/components/ui/Modal'
import { OUTSTANDING, PaymentTabs } from '@/components/ui/PaymentTabs'
import { SearchSelect } from '@/components/ui/SearchSelect'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States'
import { useApiQuery, usePrefetchNextPage } from '@/offline/query'
import type { Vendor } from '../vendors/VendorsPage'
import { balanceOf, type PaginatedPurchases, type Purchase } from './api'
import { PurchaseDetailDialog } from './PurchaseDetailDialog'
import { Select } from '@/components/ui/Select'

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100, 250, 500]
const NO_FILTERS = { vendorId: '', paymentStatus: '', returnStatus: '', status: '', dateFrom: '', dateTo: '', search: '', product: '' }

const statusClass = (s: string) =>
  s === 'PAID' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' : s === 'PARTIAL' ? 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100' : 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300'

/** Purchases list: the web app's filters, columns and totals, with a saved copy offline. */
export default function PurchasesPage() {
  const { record } = useAuth()
  const [params, setParams] = useSearchParams()
  const [page, setPage] = useState(1)
  const [f, setF] = useState(NO_FILTERS)
  const [pageSize, setPageSize] = useState(PAGE_SIZE_OPTIONS[0])
  const [open, setOpen] = useState<string | null>(params.get('open'))
  const vendors = useApiQuery<Vendor[]>('/vendors')

  const q = useApiQuery<PaginatedPurchases | Purchase[]>('/purchases', { page, limit: pageSize, ...f })
  const paged = q.data && !Array.isArray(q.data) ? q.data : undefined
  usePrefetchNextPage('/purchases', { page, limit: pageSize, ...f }, page, pageSize, paged?.total)
  // The count beside each payment tab, under the other filters (countOnly: the API sends just the total).
  const countBase = { ...f, paymentStatus: '', page: 1, limit: 1, countOnly: 'true' }
  const outstandingCount = useApiQuery<PaginatedPurchases | Purchase[]>('/purchases', { ...countBase, paymentStatus: OUTSTANDING })
  const paidCount = useApiQuery<PaginatedPurchases | Purchase[]>('/purchases', { ...countBase, paymentStatus: 'PAID' })
  const totalOf = (r: typeof outstandingCount) => (r.data && !Array.isArray(r.data) ? r.data.total : undefined)
  const tabCounts = { [OUTSTANDING]: totalOf(outstandingCount), PAID: totalOf(paidCount), '': (totalOf(outstandingCount) ?? 0) + (totalOf(paidCount) ?? 0) }
  const items = paged?.items ?? (Array.isArray(q.data) ? q.data : [])
  const totalPages = paged ? Math.max(1, Math.ceil(paged.total / pageSize)) : 1
  const filtered = Object.values(f).some(Boolean)
  const set = (patch: Partial<typeof f>) => { setF((p) => ({ ...p, ...patch })); setPage(1) }
  const vendorOptions = (vendors.data ?? []).map((v) => ({ value: v.id, label: v.company, hint: v.contactPhone }))
  const toRow = (p: Purchase): ReportRow => ({
    'PO #': p.purchaseNumber, Vendor: p.vendorName ?? '', Date: new Date(p.purchaseDate).toLocaleDateString('en-CA'), Items: p.items.length, Total: wholeAmount(p.grandTotal),
    'Purchase Return': wholeAmount(p.returnedTotal ?? 0), Paid: wholeAmount(p.amountPaid), Balance: wholeAmount(p.grandTotal - (p.returnedTotal ?? 0) - p.amountPaid),
  })
  /** Every purchase matching the filters (not just this page); offline it falls back to the page on screen. */
  const reportRows = async () => {
    try {
      const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][])
      const all = await apiFetch<Purchase[] | PaginatedPurchases>(`/purchases?${qs}`)
      return (Array.isArray(all) ? all : all.items).map(toRow)
    } catch { return items.map(toRow) }
  }

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div><h1 className="text-[22px] font-bold tracking-tight">Purchases</h1><p className="text-sm text-neutral-500">Stock received from vendors</p></div>
        <FilterToggle />
      </div>
      <div className="flex gap-2">
        <div className="flex flex-1 gap-2 [&>*]:flex-1">
          <ReportButton title="Purchases" rows={[]} getRows={reportRows} totalColumns={['Total', 'Purchase Return', 'Paid', 'Balance']}
            subtitle={f.dateFrom || f.dateTo ? `${f.dateFrom || 'start'} to ${f.dateTo || 'today'}` : 'All dates'}
            info={[`Vendor: ${vendorOptions.find((v) => v.value === f.vendorId)?.label ?? 'All'}`, `Payment: ${f.paymentStatus || 'All'}`, `Status: ${f.status || 'All'}`, ...(f.search ? [`Search: ${f.search}`] : []), ...(f.product ? [`Product: ${f.product}`] : [])]}
            summary={(printed) => {
              const sum = (c: string) => printed.reduce((n, r) => n + (Number(String(r[c]).replace(/,/g, '')) || 0), 0)
              const billed = sum('Total'); const returned = sum('Purchase Return'); const paid = sum('Paid')
              return [['Purchases', printed.length], ['Total purchased', wholeAmount(billed)], ['Total paid', wholeAmount(paid)], ['Purchase returns', wholeAmount(returned)], ['Outstanding', wholeAmount(billed - returned - paid)]]
            }} />
          {can(record, 'purchases:create') && <Link className={`${btnPrimary} text-center`} to="/purchases/new">+ New Purchase</Link>}
        </div>
      </div>

      <PaymentTabs value={f.paymentStatus} onChange={(v) => set({ paymentStatus: v })} counts={tabCounts} />
      <FilterPanel activeCount={Object.values(f).filter(Boolean).length}>
      <input className={inputCls} type="search" aria-label="Search purchases" placeholder="Search PO or vendor invoice number" value={f.search} onChange={(e) => set({ search: e.target.value })} />
      <input className={inputCls} type="search" aria-label="Search by product" placeholder="Search by product" value={f.product} onChange={(e) => set({ product: e.target.value })} />
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <SearchSelect label="Vendor filter" value={f.vendorId} options={vendorOptions} onChange={(v) => set({ vendorId: v })} emptyLabel="All vendors" />
        <Select className={inputCls} aria-label="Payment status" value={f.paymentStatus} onChange={(e) => set({ paymentStatus: e.target.value })}>
          <option value="">All payments</option><option value="OUTSTANDING">OUTSTANDING (unpaid + partial)</option><option value="PAID">PAID</option><option value="PARTIAL">PARTIAL</option><option value="UNPAID">UNPAID</option>
        </Select>
        <Select className={inputCls} aria-label="Return status" value={f.returnStatus} onChange={(e) => set({ returnStatus: e.target.value })}>
          <option value="">All returns</option><option value="ANY">Any return (partial or full)</option><option value="PARTIAL">Partially returned</option><option value="FULL">Fully returned</option>
        </Select>
        <Select className={inputCls} aria-label="Status" value={f.status} onChange={(e) => set({ status: e.target.value })}>
          <option value="">All statuses</option><option value="DRAFT">DRAFT</option><option value="RECEIVED">RECEIVED</option><option value="CANCELLED">CANCELLED</option>
        </Select>
        <div className="flex gap-2">
          <input className={inputCls} type="date" aria-label="From date" value={f.dateFrom} max={f.dateTo || undefined} onChange={(e) => set({ dateFrom: e.target.value, dateTo: f.dateTo && e.target.value > f.dateTo ? e.target.value : f.dateTo })} />
          <input className={inputCls} type="date" aria-label="To date" value={f.dateTo} min={f.dateFrom || undefined} onChange={(e) => set({ dateTo: e.target.value })} />
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button className={btn} disabled={!filtered} onClick={() => { setF(NO_FILTERS); setPage(1) }}>Clear filters</button>
        <label className="flex items-center gap-2 text-sm text-neutral-500">Rows per page
          <Select className={`${inputCls} w-20`} aria-label="Rows per page" value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1) }}>{PAGE_SIZE_OPTIONS.map((n) => <option key={n} value={n}>{n}</option>)}</Select>
        </label>
      </div>
      </FilterPanel>
      <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />

      {paged?.summary && (
        <dl className="grid grid-cols-2 gap-2.5" data-testid="purchases-summary">
          {([['Total purchased', paged.summary.billed], ['Paid', paged.summary.paid], ...(paged.summary.returned !== undefined ? [['Returned', paged.summary.returned]] : []), ['Outstanding', paged.summary.outstanding]] as [string, number][]).map(([k, v]) => (
            <div key={k} className={`${cardCls} !px-3.5 !py-3`}><dt>{k}</dt><dd className="mt-1 text-lg tabular-nums">{wholeAmount(v)}</dd></div>
          ))}
        </dl>
      )}

      {q.error && !q.data ? (
        <ErrorState title="Failed to load purchases" detail={q.error.message} onRetry={() => void q.refresh()} />
      ) : q.loading && !q.data ? (
        <LoadingState label="Loading purchases…" />
      ) : (
        <ul className="space-y-2">
          {items.map((p) => (
            <li key={p.id} className={cardCls} data-testid={`purchase-${p.id}`}>
              <button className="block w-full text-left" onClick={() => { setOpen(p.id); setParams({ open: p.id }, { replace: true }) }}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[15px] font-semibold">{p.purchaseNumber}</p>
                    <p className="text-[15px] font-semibold">{p.vendorName ?? 'Vendor'}</p>
                    <p className="text-neutral-500">{new Date(p.purchaseDate).toLocaleDateString()} · {p.items.length} item{p.items.length === 1 ? '' : 's'}{p.vendorInvoiceNumber ? ` · Vendor inv ${p.vendorInvoiceNumber}` : ''}</p>
                    <p className="text-neutral-500 tabular-nums">Total {wholeAmount(p.grandTotal)}{p.returnedTotal ? ` · Returned ${wholeAmount(p.returnedTotal)}` : ''} · Paid {wholeAmount(p.amountPaid)} · Balance {wholeAmount(balanceOf(p))}</p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${statusClass(p.paymentStatus)}`}>{p.paymentStatus}</span>
                    <span className="text-base font-bold tabular-nums">{wholeAmount(p.grandTotal)}</span>
                    {p.status === 'CANCELLED' && <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs text-red-800 dark:bg-red-900/40 dark:text-red-200">Cancelled</span>}
                    {(p.advanceApplied ?? 0) > 0 && <span className="text-xs text-neutral-500">Advance</span>}
                    {p.returnStatus === 'PARTIAL' && <span className="text-xs text-neutral-500">Partially returned</span>}
                    {p.returnStatus === 'FULL' && <span className="text-xs text-neutral-500">Fully returned</span>}
                  </div>
                </div>
              </button>
            </li>
          ))}
          {items.length === 0 && <EmptyState title={filtered ? 'No matching purchases' : 'No purchases yet'} hint={filtered ? 'Try different filters' : 'Receive your first purchase from a vendor'} />}
        </ul>
      )}
      {paged && totalPages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <button className={btn} disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
          <span>Page {page} of {totalPages}</span>
          <button className={btn} disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Next</button>
        </div>
      )}
      {open && <PurchaseDetailDialog purchaseId={open} onClose={() => { setOpen(null); setParams({}, { replace: true }) }} />}
    </section>
  )
}
