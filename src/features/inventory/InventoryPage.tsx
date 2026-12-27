import { formatRs, priceAmount, wholeAmount } from '@/lib/money'
import { useMemo, useState } from 'react'
import { useAuth } from '@/auth/auth-store'
import { can } from '@/auth/permissions'
import { DataNotice } from '@/components/ui/DataNotice'
import { FilterPanel, FilterToggle } from '@/components/ui/FilterPanel'
import { btn, btnPrimary, cardCls, inputCls, Modal } from '@/components/ui/Modal'
import { ReportButton } from '@/components/ui/ReportButton'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States'
import { useApiQuery } from '@/offline/query'
import { useBranchScope } from '../shared/branch'
import { useProductBatches } from '../sales/data'
import { AdjustStockDialog } from './AdjustStockDialog'
import { expiryState, matchesStockFilter, stockFilters, type BranchConfig, type InventoryRollup, type ProductVendorSummary, type StockFilter } from './api'
import { Select } from '@/components/ui/Select'

const TONE = {
  expired: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200',
  warn: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100',
  soon: 'border border-neutral-300 dark:border-neutral-600',
  ok: 'bg-neutral-200 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300',
} as const

function ExpiryBadge({ date, warnDays }: { date: string; warnDays: number }) {
  const s = expiryState(date, warnDays)
  return <span className={`rounded-full px-2 py-0.5 text-xs ${TONE[s.tone]}`}>{s.label}</span>
}

/** Batches on hand for one product (emptied batches are not listed), as on the web. */
function BatchDialog({ productId, productName, warnDays, onClose }: { productId: string; productName: string; warnDays: number; onClose: () => void }) {
  const scope = useBranchScope()
  const q = useProductBatches(productId, scope)
  const batches = (q.data ?? []).filter((b) => b.quantity > 0)
  return (
    <Modal title={`Batches — ${productName}`} onClose={onClose} wide footer={<button className={btn} onClick={onClose}>Close</button>}>
      <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />
      {!q.data ? (q.error ? <p role="alert" className="text-sm text-red-600">{q.error.message}</p> : <LoadingState />) : batches.length === 0 ? (
        <p className="py-6 text-center text-sm text-neutral-500">No batches on hand at this branch.</p>
      ) : (
        <ul className="space-y-2">
          {batches.map((b) => (
            <li key={b.id} className={cardCls}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-[15px] font-semibold">{b.batchNumber}</p>
                  <p className="text-neutral-500">Expires {new Date(b.expiryDate).toLocaleDateString()}</p>
                  <p className="text-neutral-500 tabular-nums">Purchase {b.purchasePrice != null ? priceAmount(b.purchasePrice) : '—'} · Sale {b.sellingPrice != null ? priceAmount(b.sellingPrice) : '—'}</p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <b className="tabular-nums">{b.quantity}</b>
                  <ExpiryBadge date={b.expiryDate} warnDays={warnDays} />
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}

/** Inventory: batch-level stock on hand, with the web's stock filters, period report, low-stock and expiry flags. */
export default function InventoryPage() {
  const { record } = useAuth()
  const scope = useBranchScope()
  const [range, setRange] = useState({ from: '', to: '' })
  const [search, setSearch] = useState('')
  const [stockFilter, setStockFilter] = useState<StockFilter>('all')
  const [detail, setDetail] = useState<{ id: string; name: string } | null>(null)
  const [adjusting, setAdjusting] = useState(false)
  const dated = !!(range.from || range.to)

  const q = useApiQuery<InventoryRollup[]>('/inventory', { from: range.from || undefined, to: range.to || undefined })
  const vendors = useApiQuery<ProductVendorSummary[]>('/vendor-products/summary')
  const branches = useApiQuery<BranchConfig[]>('/branches')
  // Stock values (cost / trade) come from the inventory report, as on the web.
  const report = useApiQuery<{ summary: { totalCostValue: number; totalRetailValue: number } }>('/reports/inventory')
  const vendorsByProduct = useMemo(() => new Map((vendors.data ?? []).map((r) => [r.productId, r.vendors])), [vendors.data])
  const rollup = useMemo(() => q.data ?? [], [q.data])

  // Expiring in X days (Configurations): the branch being looked at, or the main branch when all branches are shown.
  const cfgBranch = (branches.data ?? []).find((b) => b.id === scope) ?? (branches.data ?? []).find((b) => b.isMain) ?? (branches.data ?? [])[0]
  const expiryEnabled = cfgBranch?.expiryAlertEnabled ?? true
  const expiryDays = cfgBranch?.expiryAlertDays ?? 30
  const choices = stockFilters(expiryDays, expiryEnabled)
  // A chosen "Expiring" filter falls back to all stock when the setting is switched off.
  const active: StockFilter = stockFilter === 'expiring' && !expiryEnabled ? 'all' : stockFilter

  const overview = useMemo(() => ({
    products: rollup.length,
    units: rollup.reduce((n, r) => n + Math.max(r.totalQuantity, 0), 0),
    low: rollup.filter((r) => matchesStockFilter(r, 'low', expiryDays)).length,
    expiring: rollup.filter((r) => matchesStockFilter(r, 'expiring', expiryDays)).length,
    expiredUnits: rollup.reduce((n, r) => n + (r.expiredQuantity ?? 0), 0),
    opening: rollup.reduce((n, r) => n + (r.openingQuantity ?? 0), 0),
    received: rollup.reduce((n, r) => n + (r.receivedQuantity ?? 0), 0),
    sold: rollup.reduce((n, r) => n + (r.soldQuantity ?? 0), 0),
  }), [rollup, expiryDays])

  const shown = useMemo(() => {
    const t = search.trim().toLowerCase()
    return rollup.filter((r) => matchesStockFilter(r, active, expiryDays) && (!t || r.productName.toLowerCase().includes(t) || (r.barcode ?? '').toLowerCase().includes(t)))
  }, [rollup, active, expiryDays, search])

  const stats: [string, number, string?][] = range.from
    ? [['Opening stock', overview.opening, `Start of ${range.from}`], ['Received', overview.received, 'Purchases and added stock'], ['Sold', overview.sold], ['Closing stock', overview.units, range.to ? `End of ${range.to}` : 'Today'], ['Low stock', overview.low, 'Products at or below minimum']]
    : [['Products in stock list', overview.products], [dated ? `Units on hand at end of ${range.to}` : 'Units on hand', overview.units], ['Low stock', overview.low, 'Products at or below minimum'],
       ...(dated ? [] : [...(expiryEnabled ? [[`Expiring in ${expiryDays} days`, overview.expiring, 'Products'] as [string, number, string]] : []), ['Expired units', overview.expiredUnits, 'Still on hand'] as [string, number, string]])]

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-[22px] font-bold tracking-tight">Inventory</h1>
          <p className="text-sm text-neutral-500">Batch-level stock on hand, by branch</p>
        </div>
        <FilterToggle />
      </div>
      <div className="flex gap-2">
        <div className="flex flex-1 gap-2 [&>*]:flex-1">
          <ReportButton title="Inventory" subtitle={dated ? `${range.from || 'start'} to ${range.to || 'today'}` : 'Current stock'} info={[`Stock: ${choices.find((f) => f.value === active)?.label ?? 'All stock'}`]}
            summary={stats.map(([k, v]) => [k, v] as [string, number])} totalColumns={['On hand', 'Closing', 'Opening', 'Received', 'Sold']}
            rows={shown.map((r) => ({
              Product: r.productName, Unit: r.unit, Barcode: r.barcode ?? '', [range.from ? 'Closing' : 'On hand']: r.totalQuantity, 'Min stock': r.minStockLevel ?? '', 'Low stock': r.isLowStock ? 'Yes' : '',
              ...(range.from ? { Opening: r.openingQuantity ?? 0, Received: r.receivedQuantity ?? 0, Sold: r.soldQuantity ?? 0 } : {}),
              ...(!dated ? { 'Expired units': r.expiredQuantity ?? 0, 'Nearest expiry': r.nearestExpiryDate ? new Date(r.nearestExpiryDate).toLocaleDateString('en-CA') : '' } : {}),
            }))} />
          {can(record, 'inventory:adjust') && <button className={btnPrimary} onClick={() => setAdjusting(true)}>Adjust Stock</button>}
        </div>
      </div>

      <FilterPanel activeCount={(active !== 'all' ? 1 : 0) + (dated ? 1 : 0) + (search ? 1 : 0)}>
      <input className={inputCls} type="search" aria-label="Search inventory" placeholder="Search inventory..." value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="grid grid-cols-1 gap-2">
        <Select className={inputCls} aria-label="Stock status" value={active} onChange={(e) => setStockFilter(e.target.value as StockFilter)}>
          {choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </Select>
        <div className="flex gap-2 sm:col-span-2">
          <input className={inputCls} type="date" aria-label="From date" value={range.from} max={range.to || undefined} onChange={(e) => setRange({ from: e.target.value, to: range.to && e.target.value > range.to ? e.target.value : range.to })} />
          <input className={inputCls} type="date" aria-label="To date" value={range.to} min={range.from || undefined} onChange={(e) => setRange({ ...range, to: e.target.value })} />
          <button className={btn} disabled={!dated && active === 'all' && !search} onClick={() => { setRange({ from: '', to: '' }); setStockFilter('all'); setSearch('') }}>Clear</button>
        </div>
      </div>
      </FilterPanel>
      <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />

      {rollup.length > 0 && (
        <>
          <dl className="grid grid-cols-2 gap-2.5" data-testid="inventory-stats">
            {stats.map(([k, v, hint]) => (
              <div key={k} className={`${cardCls}`}><dt>{k}</dt><dd className="mt-1 text-xl tabular-nums">{v}</dd>{hint && <p className="text-xs text-neutral-500">{hint}</p>}</div>
            ))}
            {report.data && ([['Stock value (cost)', report.data.summary.totalCostValue], ['Stock value (trade)', report.data.summary.totalRetailValue]] as const).map(([k, v]) => (
              <div key={k} className={`${cardCls}`}><dt>{k}</dt><dd className="mt-1 text-xl tabular-nums">{wholeAmount(v)}</dd></div>
            ))}
          </dl>
          {dated && <p className="text-xs text-neutral-500">Stock is rebuilt from the stock movements. Expiry details only exist for today. Stock values are as of now.</p>}
        </>
      )}

      {q.error && !q.data ? <ErrorState title="Failed to load inventory" detail={q.error.message} onRetry={() => void q.refresh()} />
        : q.loading && !q.data ? <LoadingState label="Loading inventory…" />
        : rollup.length === 0 ? <EmptyState title="No stock yet" hint="Receive a purchase or adjust stock to get started" />
        : (
          <ul className="space-y-2">
            {shown.map((r) => (
              <li key={r.productId} className={cardCls} data-testid={`stock-${r.productId}`}>
                <button className="block w-full text-left" onClick={() => setDetail({ id: r.productId, name: r.productName })}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[15px] font-semibold">{r.productName} <span className="font-normal text-neutral-500">· {r.unit}</span></p>
                      {r.barcode && <p className="text-neutral-500">{r.barcode}</p>}
                      {(vendorsByProduct.get(r.productId) ?? []).length > 0 && <p className="text-neutral-500">{(vendorsByProduct.get(r.productId) ?? []).map((v, i, all) => <span key={v.vendorId} className={i === 0 && all.length > 1 ? 'font-semibold' : undefined}>{i > 0 && ', '}{v.company}: {formatRs(v.purchasePrice)}</span>)}</p>}
                      {range.from && <p className="text-neutral-500 tabular-nums">Opening {r.openingQuantity ?? 0} · Received {r.receivedQuantity ?? 0} · Sold {r.soldQuantity ?? 0}</p>}
                      {!dated && r.nearestExpiryDate && <p className="flex items-center gap-2 text-neutral-500">Nearest expiry {new Date(r.nearestExpiryDate).toLocaleDateString()} <ExpiryBadge date={r.nearestExpiryDate} warnDays={expiryEnabled ? expiryDays : 30} /></p>}
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span className="text-xs text-neutral-500">{range.from ? 'Closing' : 'On hand'}</span>
                      <b className="text-lg tabular-nums">{r.totalQuantity}</b>
                      {r.isLowStock && <span className={`rounded-full px-2 py-0.5 text-xs ${TONE.warn}`}>Low stock</span>}
                      {!!r.expiredQuantity && <span className={`rounded-full px-2 py-0.5 text-xs ${TONE.expired}`}>{r.expiredQuantity} expired</span>}
                      {!!r.minStockLevel && <span className="text-xs text-neutral-500">Min {r.minStockLevel}</span>}
                    </div>
                  </div>
                </button>
              </li>
            ))}
            {shown.length === 0 && <EmptyState title="No matching stock" hint="Try different filters" />}
          </ul>
        )}

      {detail && <BatchDialog productId={detail.id} productName={detail.name} warnDays={expiryEnabled ? expiryDays : 30} onClose={() => setDetail(null)} />}
      {adjusting && <AdjustStockDialog defaultBranchId={scope} onClose={() => setAdjusting(false)} />}
    </section>
  )
}
