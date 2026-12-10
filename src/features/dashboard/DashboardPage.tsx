import { roundMoney } from '@/lib/money'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { useAuth } from '@/auth/auth-store'
import { can } from '@/auth/permissions'
import { DataNotice } from '@/components/ui/DataNotice'
import { FilterPanel, FilterToggle } from '@/components/ui/FilterPanel'
import { btn, cardCls, inputCls } from '@/components/ui/Modal'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States'
import { useOnline } from '@/hooks/useOnline'
import { useApiQuery, type ApiQuery } from '@/offline/query'
import { useBranchScope } from '../shared/branch'
import { useRealtime } from './useRealtime'
import { AreaTrend, Bars, Donut } from './charts'
import { canOpenHref, csv, dashboardAccess, dashboardPresets, isTodayPeriod, summaryRange, type DashboardSummary, type InventoryReport, type Overview, type SalesReport } from './dashboard-api'

const money = (n: number) => n.toFixed(0)

function Stat({ title, value, hint, to }: { title: string; value: string | number; hint?: string; to?: string }) {
  const body = <><dt className="text-xs uppercase tracking-wide text-neutral-500">{title}</dt><dd className="truncate text-xl font-semibold tabular-nums">{value}</dd>{hint && <p className="truncate text-xs text-neutral-500">{hint}</p>}</>
  return to ? <Link to={to} className={cardCls}>{body}</Link> : <div className={cardCls}>{body}</div>
}

function saveCsv(filename: string, rows: Record<string, string | number>[]) {
  if (rows.length === 0) return
  const url = URL.createObjectURL(new Blob([csv(rows)], { type: 'text/csv;charset=utf-8;' }))
  const a = document.createElement('a')
  a.href = url; a.download = filename
  document.body.appendChild(a); a.click(); document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

/** Shared loading / error / stale-copy handling of one section. */
function Section<T>({ title, q, what, action, children }: { title: string; q: ApiQuery<T>; what: string; action?: React.ReactNode; children: (d: T) => React.ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">{title}</h2>{action}</div>
      <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />
      {q.error && !q.data ? <ErrorState title={`Failed to load ${what}`} detail={q.error.message} onRetry={() => void q.refresh()} />
        : q.data ? children(q.data) : <LoadingState />}
    </section>
  )
}

export function DashboardPage() {
  const { record } = useAuth()
  const scope = useBranchScope()
  const presets = useMemo(() => dashboardPresets(), [])
  const [range, setRange] = useState({ from: presets[1].from, to: presets[1].to })
  const has = (k: string) => can(record, k)
  const access = dashboardAccess(has)
  const activePreset = presets.find((p) => p.from === range.from && p.to === range.to)?.key
  const showFilters = access.sales || access.inventory || access.accounting
  const branch = scope ?? undefined
  const online = useOnline()
  const { connected, lastEventAt } = useRealtime(scope)

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h1 className="text-xl font-semibold">Welcome back{record?.username ? `, ${record.username}` : ''}</h1><p className="text-sm text-neutral-500">Here's what's happening across your distribution business.</p></div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {online && <LiveIndicator connected={connected} lastEventAt={lastEventAt} />}
          {showFilters && <FilterToggle />}
        </div>
      </div>
      {showFilters && (
        <FilterPanel activeCount={range.from !== presets[1].from || range.to !== presets[1].to ? 1 : 0}>
        <div className="space-y-2">
          <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Period">
            {presets.map((p) => <button key={p.key} aria-pressed={activePreset === p.key} className={`shrink-0 rounded-full border px-3 py-1 text-sm ${activePreset === p.key ? 'border-teal-700 bg-teal-700 text-white' : 'border-neutral-300 text-neutral-600 dark:border-neutral-700 dark:text-neutral-400'}`} onClick={() => setRange({ from: p.from, to: p.to })}>{p.label}</button>)}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <input className={inputCls} type="date" aria-label="From date" value={range.from} max={range.to} onChange={(e) => setRange({ from: e.target.value, to: e.target.value > range.to ? e.target.value : range.to })} />
            <input className={inputCls} type="date" aria-label="To date" value={range.to} min={range.from} onChange={(e) => setRange({ ...range, to: e.target.value })} />
          </div>
        </div>
        </FilterPanel>
      )}
      {access.summary && <OverviewSection branchId={branch} from={range.from} to={range.to} has={has} />}
      {access.accounting && <FinanceKpis branchId={branch} />}
      {access.sales && <SalesSection branchId={branch} from={range.from} to={range.to} canExport={has('reports:export')} />}
      {access.inventory && <InventorySection branchId={branch} from={range.from} to={range.to} canExport={has('reports:export')} />}
      {!access.accounting && !access.summary && !access.sales && !access.inventory && <EmptyState title="No dashboard reports yet" hint="You don't have access to any dashboard reports yet. Ask an administrator for report access." />}
    </section>
  )
}

function OverviewSection({ branchId, from, to, has }: { branchId?: string; from: string; to: string; has: (k: string) => boolean }) {
  const q = useApiQuery<DashboardSummary>('/reports/dashboard-summary', { ...summaryRange(from, to), branchId })
  const isToday = isTodayPeriod(from, to)
  const period = isToday ? 'today' : 'in period'
  return (
    <Section title="Overview" q={q} what="the overview">{(d) => {
      const t = d.totals, c = d.catalog
      const link = (href: string) => (canOpenHref(has, href) ? href : undefined)
      return (
        <>
          <dl className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-5">
            <Stat title="Sales orders" value={t.salesOrders} hint={`${t.salesOrdersToday} ${period} · ${money(t.salesAmount)}`} to={link('/sales')} />
            <Stat title={isToday ? "Today's sales" : 'Sales in period'} value={money(t.salesAmountToday)} hint={`${t.salesOrdersToday} orders`} to={link('/sales')} />
            <Stat title="Purchase orders" value={t.purchaseOrders} hint={`${t.purchaseOrdersToday} ${period}`} to={link('/purchases')} />
            <Stat title="Open invoices" value={t.openInvoices} hint="Unpaid or partly paid" to={link('/sales')} />
            <Stat title="Customers" value={c.customers} to={link('/customers')} />
            <Stat title="Vendors" value={c.vendors} to={link('/vendors')} />
            <Stat title="Products" value={c.products} to={link('/products')} />
            <Stat title="Manufacturers" value={c.manufacturers} to={link('/manufacturers')} />
            <Stat title="Branches" value={c.branches} to={link('/administration/branches')} />
          </dl>
          {d.branches.length > 0 && (
            <div className={cardCls}>
              <h3 className="mb-2 text-sm font-medium">By branch</h3>
              <ul className="divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
                {d.branches.map((b) => (
                  <li key={b.branchId} className="py-2"><p className="font-medium">{b.branchName}</p><p className="text-xs text-neutral-500 tabular-nums">Sales {b.salesOrders} ({isToday ? 'today' : 'period'} {b.salesOrdersToday}) · {money(b.salesAmount)} ({money(b.salesAmountToday)}) · Purchases {b.purchaseOrders} ({b.purchaseOrdersToday})</p></li>
                ))}
                {d.branches.length > 1 && <li className="py-2 font-semibold"><p>All branches</p><p className="text-xs font-normal text-neutral-500 tabular-nums">Sales {t.salesOrders} ({t.salesOrdersToday}) · {money(t.salesAmount)} ({money(t.salesAmountToday)}) · Purchases {t.purchaseOrders} ({t.purchaseOrdersToday})</p></li>}
              </ul>
            </div>
          )}
        </>
      )
    }}</Section>
  )
}

function FinanceKpis({ branchId }: { branchId?: string }) {
  const q = useApiQuery<Overview>('/accounting/reports/overview', { branchId })
  return (
    <Section title="Finance" q={q} what="finance figures">{(o) => (
      <dl className="grid grid-cols-2 gap-2 xl:grid-cols-4">
        <Stat title="Accounts Receivable" value={money(o.totalReceivable)} to="/accounting/customer-ledger?view=list&bal=1" />
        <Stat title="Accounts Payable" value={money(o.totalPayable)} to="/accounting/vendor-ledger?view=list&bal=1" />
        <Stat title="Cash + Bank" value={money(o.cashAndBankBalance)} />
        <Stat title="Net Income (this month)" value={money(o.netIncomeThisMonth)} />
      </dl>
    )}</Section>
  )
}

function SalesSection({ branchId, from, to, canExport }: { branchId?: string; from: string; to: string; canExport: boolean }) {
  const q = useApiQuery<SalesReport>('/reports/sales', { branchId, startDate: from, endDate: to })
  const [search, setSearch] = useState('')
  const exportBtn = canExport && <button className={btn} disabled={!q.data} onClick={() => q.data && saveCsv(`sales-report-${from}-to-${to}.csv`, q.data.topProducts.map((p) => ({ Product: p.productName, 'Units sold': p.quantity, Revenue: roundMoney(p.revenue) })))}>Export CSV</button>
  return (
    <Section title="Sales" q={q} what="the sales report" action={exportBtn}>{(r) => {
      const top = r.topProducts.filter((p) => p.productName.toLowerCase().includes(search.trim().toLowerCase()))
      return (
        <div className="space-y-4">
          <dl className="grid grid-cols-2 gap-2 xl:grid-cols-4">
            <Stat title="Total Revenue" value={money(r.summary.totalRevenue)} /><Stat title="Total Transactions" value={r.summary.totalTransactions} />
            <Stat title="Avg Order Value" value={money(r.summary.averageOrderValue)} /><Stat title="Tax Collected" value={money(r.summary.totalTaxCollected)} />
          </dl>
          <div className="grid gap-4 lg:grid-cols-2">
            <div className={cardCls}><h3 className="mb-2 text-base font-semibold">Revenue Trend</h3>{r.revenueTrend.length === 0 ? <p className="py-8 text-center text-sm text-neutral-500">No sales in this range</p> : <AreaTrend data={r.revenueTrend} label="Revenue trend" />}</div>
            <div className={cardCls}><h3 className="mb-2 text-base font-semibold">Sales by Category</h3>{r.categoryBreakdown.length === 0 ? <p className="py-8 text-center text-sm text-neutral-500">No sales in this range</p> : <Donut label="Sales by category" data={r.categoryBreakdown.map((c) => ({ name: c.categoryName, value: c.revenue }))} />}</div>
          </div>
          <div className="space-y-2">
            <h3 className="text-sm font-medium">Top Products</h3>
            {r.topProducts.length === 0 ? <p className="text-sm text-neutral-500">No sales in this range</p> : (
              <>
                <input className={inputCls} type="search" aria-label="Search products" placeholder="Search products..." value={search} onChange={(e) => setSearch(e.target.value)} />
                <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-300 text-sm dark:divide-neutral-800 dark:border-neutral-700">
                  {top.map((p) => <li key={p.productId} className="flex items-center justify-between gap-2 px-3 py-2"><span className="min-w-0"><span className="block truncate">{p.productName}</span><span className="text-xs text-neutral-500">{p.quantity} units</span></span><b className="tabular-nums">{money(p.revenue)}</b></li>)}
                </ul>
              </>
            )}
          </div>
        </div>
      )
    }}</Section>
  )
}

function InventorySection({ branchId, from, to, canExport }: { branchId?: string; from: string; to: string; canExport: boolean }) {
  const q = useApiQuery<InventoryReport>('/reports/inventory', { branchId, startDate: from, endDate: to })
  const [search, setSearch] = useState('')
  const exportBtn = canExport && <button className={btn} disabled={!q.data} onClick={() => q.data && saveCsv('inventory-report.csv', q.data.items.map((i) => ({ Product: i.productName, Unit: i.unit, Stock: i.totalQuantity, 'Low stock': i.isLowStock ? 'Yes' : 'No', 'Nearest expiry': i.nearestExpiryDate ?? '' })))}>Export CSV</button>
  return (
    <Section title="Inventory" q={q} what="the inventory report" action={exportBtn}>{(r) => {
      const items = r.items.filter((i) => i.productName.toLowerCase().includes(search.trim().toLowerCase()))
      return (
        <div className="space-y-4">
          <dl className="grid grid-cols-2 gap-2 xl:grid-cols-4">
            <Stat title="Total Cost Value" value={money(r.summary.totalCostValue)} /><Stat title="Total Trade Value" value={money(r.summary.totalRetailValue)} />
            <Stat title="Low Stock Items" value={r.summary.lowStockCount} /><Stat title="Out of Stock" value={r.summary.outOfStockCount} />
          </dl>
          <div className="grid gap-4 lg:grid-cols-2">
            <div className={cardCls}><h3 className="mb-2 text-base font-semibold">Stock Movement</h3>{r.movementTrend.length === 0 ? <p className="py-8 text-center text-sm text-neutral-500">No movement in this range</p> : <Bars label="Stock movement" data={r.movementTrend} series={[{ key: 'purchaseIn', name: 'Purchased in', color: '#16a34a' }, { key: 'saleOut', name: 'Sold out', color: '#2563eb' }, { key: 'adjustment', name: 'Adjustments', color: '#d97706' }]} />}</div>
            <div className={cardCls}><h3 className="mb-2 text-base font-semibold">Stock by Category</h3>{r.categoryBreakdown.length === 0 ? <p className="py-8 text-center text-sm text-neutral-500">No stock on hand</p> : <Donut label="Stock by category" format={(n) => String(roundMoney(n))} data={r.categoryBreakdown.map((c) => ({ name: c.categoryName, value: c.totalQuantity }))} />}</div>
          </div>
          <div className="space-y-2">
            <h3 className="text-sm font-medium">Inventory</h3>
            {r.items.length === 0 ? <p className="text-sm text-neutral-500">No products found</p> : (
              <>
                <input className={inputCls} type="search" aria-label="Search inventory" placeholder="Search inventory..." value={search} onChange={(e) => setSearch(e.target.value)} />
                <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-300 text-sm dark:divide-neutral-800 dark:border-neutral-700">
                  {items.map((i) => (
                    <li key={i.productId} className="flex items-center justify-between gap-2 px-3 py-2">
                      <span className="min-w-0"><span className="block truncate">{i.productName}</span><span className="text-xs text-neutral-500">{i.totalQuantity} {i.unit}{i.nearestExpiryDate ? ` · Exp ${new Date(i.nearestExpiryDate).toLocaleDateString()}` : ''}</span></span>
                      <span className={`shrink-0 text-xs ${i.totalQuantity === 0 ? 'text-red-600' : i.isLowStock ? 'text-amber-600' : 'text-neutral-500'}`}>{i.totalQuantity === 0 ? 'Out of stock' : i.isLowStock ? 'Low stock' : 'In stock'}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </div>
      )
    }}</Section>
  )
}

function LiveIndicator({ connected, lastEventAt }: { connected: boolean; lastEventAt: Date | null }) {
  return (
    <span role="status" title={lastEventAt ? `Last change received ${lastEventAt.toLocaleTimeString()}` : undefined}
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${connected ? 'bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300' : 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400'}`}>
      <span className={`size-1.5 rounded-full ${connected ? 'animate-pulse bg-green-600' : 'bg-neutral-500'}`} />
      {connected ? 'Live' : 'Reconnecting…'}
      {connected && lastEventAt && <span className="font-normal opacity-80">· updated {lastEventAt.toLocaleTimeString()}</span>}
    </span>
  )
}
