import { roundMoney, wholeAmount } from '@/lib/money'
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
import type { PaginatedSales, Sale } from '../sales/api'
import { useBranchScope } from '../shared/branch'
import { useRealtime } from './useRealtime'
import { AreaTrend } from './charts'
import { canOpenHref, csv, dashboardAccess, dashboardPresets, isTodayPeriod, summaryRange, type DashboardSummary, type InventoryReport, type Overview, type SalesReport } from './dashboard-api'

const money = wholeAmount

function Stat({ title, value, hint, to }: { title: string; value: string | number; hint?: string; to?: string }) {
  const body = <><dt className="text-xs uppercase tracking-wide text-neutral-500">{title}</dt><dd className="truncate text-xl font-semibold tabular-nums">{value}</dd>{hint && <p className="truncate text-xs text-neutral-500">{hint}</p>}</>
  return to ? <Link to={to} className={cardCls}>{body}</Link> : <div className={cardCls}>{body}</div>
}

const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening' }

const TONES = {
  indigo: 'bg-indigo-50 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300',
  green: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  blue: 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300',
  red: 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300',
}

/** A headline figure: small caps label, big number, and a coloured chip (the card on the Overview). */
function Kpi({ title, value, chip, tone, hint, to }: { title: string; value: string | number; chip?: string; tone: keyof typeof TONES; hint?: string; to?: string }) {
  const body = (
    <>
      <dt className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">{title}</dt>
      <dd className="mt-1.5 truncate text-[26px] font-bold leading-tight tracking-tight tabular-nums">{value}</dd>
      {chip && <span className={`mt-1.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONES[tone]}`}>{chip}</span>}
      {hint && <p className="mt-1 truncate text-xs text-neutral-500">{hint}</p>}
    </>
  )
  return to ? <Link to={to} className={`${cardCls} block`}>{body}</Link> : <div className={cardCls}>{body}</div>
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
  const branchLabel = scope ? (record?.branches ?? []).find((b) => b.id === scope)?.name ?? 'Selected branch' : 'All branches'

  return (
    <section className="space-y-6">
      <div className="space-y-3">
        <div>
          <h1 className="text-[22px] font-bold tracking-tight">{greeting()}{record?.username ? `, ${record.username}` : ''}</h1>
          <p className="text-sm text-neutral-500">Distribution summary for {range.from} to {range.to} · {branchLabel}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button className={btn} onClick={() => window.print()}>Print</button>
          {online && <LiveIndicator connected={connected} lastEventAt={lastEventAt} />}
          <span className="flex-1" />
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
      {access.sales && <RevenueTrendCard branchId={branch} from={range.from} to={range.to} />}
      {access.accounting && <FinanceKpis branchId={branch} />}
      {access.summary && <BranchCard branchId={branch} from={range.from} to={range.to} />}
      {access.sales && <TopProductsCard branchId={branch} from={range.from} to={range.to} />}
      {access.sales && <PaymentStatus branchId={branch} from={range.from} to={range.to} />}
      {access.inventory && <NeedsAttentionCard branchId={branch} from={range.from} to={range.to} />}
      {access.inventory && <InventorySection branchId={branch} from={range.from} to={range.to} canExport={has('reports:export')} />}
      {access.sales && <SalesSection branchId={branch} from={range.from} to={range.to} canExport={has('reports:export')} />}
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
          <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi title="Sales orders" value={t.salesOrders} chip={`${t.salesOrdersToday} ${period}`} tone="indigo" hint={`${money(t.salesAmount)} total value`} to={link('/sales')} />
            <Kpi title={isToday ? "Today's sales" : 'Sales in period'} value={money(t.salesAmountToday)} chip={`${t.salesOrdersToday} orders`} tone="green" to={link('/sales')} />
            <Kpi title="Purchase orders" value={t.purchaseOrders} chip={`${t.purchaseOrdersToday} ${period}`} tone="blue" to={link('/purchases')} />
            <Kpi title="Open invoices" value={t.openInvoices} chip="Unpaid" tone="red" hint="Unpaid or part paid" to={link('/sales')} />
          </dl>
          <dl className="grid grid-cols-2 gap-2">
            {([['Customers', c.customers, '/customers'], ['Vendors', c.vendors, '/vendors'], ['Products', c.products, '/products'], ['Manufacturers', c.manufacturers, '/manufacturers'], ['Branches', c.branches, '/administration/branches']] as [string, number, string][]).map(([k, v, href]) => {
              const to = link(href)
              const inner = <><dt className="text-xs text-neutral-500">{k}</dt><dd className="text-base font-bold tabular-nums">{v}</dd></>
              const cls = `${cardCls} flex items-center justify-between gap-3 !py-2.5`
              return to ? <Link key={k} to={to} className={cls}>{inner}</Link> : <div key={k} className={cls}>{inner}</div>
            })}
          </dl>
        </>
      )
    }}</Section>
  )
}


function BranchCard({ branchId, from, to }: { branchId?: string; from: string; to: string }) {
  const q = useApiQuery<DashboardSummary>('/reports/dashboard-summary', { ...summaryRange(from, to), branchId })
  const d = q.data
  if (!d || d.branches.length === 0) return null
  const t = d.totals
  const isToday = isTodayPeriod(from, to)
  return (
    <div className={cardCls}>
      <h3 className="mb-2 text-sm font-medium">By branch</h3>
      <ul className="divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
        {d.branches.map((b) => (
          <li key={b.branchId} className="py-2"><p className="text-[15px] font-semibold">{b.branchName}</p><p className="text-xs text-neutral-500 tabular-nums">Sales {b.salesOrders} ({isToday ? 'today' : 'period'} {b.salesOrdersToday}) · {money(b.salesAmount)} ({money(b.salesAmountToday)}) · Purchases {b.purchaseOrders} ({b.purchaseOrdersToday})</p></li>
        ))}
        {d.branches.length > 1 && <li className="py-2 font-semibold"><p>All branches</p><p className="text-xs font-normal text-neutral-500 tabular-nums">Sales {t.salesOrders} ({t.salesOrdersToday}) · {money(t.salesAmount)} ({money(t.salesAmountToday)}) · Purchases {t.purchaseOrders} ({t.purchaseOrdersToday})</p></li>}
      </ul>
    </div>
  )
}

function FinanceKpis({ branchId }: { branchId?: string }) {
  const q = useApiQuery<Overview>('/accounting/reports/overview', { branchId })
  return (
    <Section title="Money position" q={q} what="finance figures">{(o) => {
      const rows: { label: string; value: number; color: string; to?: string }[] = [
        { label: 'Accounts Receivable', value: o.totalReceivable, color: '#818cf8', to: '/accounting/customer-ledger?view=list&bal=1' },
        { label: 'Accounts Payable', value: o.totalPayable, color: '#f79009', to: '/accounting/vendor-ledger?view=list&bal=1' },
        { label: 'Cash + Bank', value: o.cashAndBankBalance, color: o.cashAndBankBalance < 0 ? '#f97066' : '#32d583' },
        { label: 'Net Income (this month)', value: o.netIncomeThisMonth, color: o.netIncomeThisMonth < 0 ? '#f97066' : '#7a5af8' },
      ]
      const max = Math.max(1, ...rows.map((r) => Math.abs(r.value)))
      return (
        <div className="rounded-[14px] bg-ink-navy p-4 text-white shadow-sm">
          <p className="mb-3 text-xs text-slate-400">Owed in against owed out</p>
          {rows.map((r) => {
            const label = <span className="text-slate-300">{r.label}</span>
            return (
              <div key={r.label} className="mb-3">
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  {r.to ? <Link to={r.to}>{label}</Link> : label}
                  <span className={`text-sm font-semibold tabular-nums ${r.value < 0 ? 'text-red-300' : 'text-white'}`}>{money(r.value)}</span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[#1e2940]"><div className="h-full rounded-full" style={{ width: `${Math.max(3, (Math.abs(r.value) / max) * 100)}%`, background: r.color }} /></div>
              </div>
            )
          })}
          <Link to="/accounting/profit-loss" className="text-sm font-semibold text-indigo-300">Open profit and loss →</Link>
        </div>
      )
    }}</Section>
  )
}

function SalesSection({ branchId, from, to, canExport }: { branchId?: string; from: string; to: string; canExport: boolean }) {
  const q = useApiQuery<SalesReport>('/reports/sales', { branchId, startDate: from, endDate: to })
  const exportBtn = canExport && <button className={btn} disabled={!q.data} onClick={() => q.data && saveCsv(`sales-report-${from}-to-${to}.csv`, q.data.topProducts.map((p) => ({ Product: p.productName, 'Units sold': p.quantity, Revenue: roundMoney(p.revenue) })))}>Export CSV</button>
  return (
    <Section title="Sales" q={q} what="the sales report" action={exportBtn}>{(r) => {
      return (
        <div className="space-y-4">
          <dl className="grid grid-cols-2 gap-2 xl:grid-cols-4">
            <Stat title="Total Revenue" value={money(r.summary.totalRevenue)} /><Stat title="Total Transactions" value={r.summary.totalTransactions} />
            <Stat title="Avg Order Value" value={money(r.summary.averageOrderValue)} /><Stat title="Tax Collected" value={money(r.summary.totalTaxCollected)} />
          </dl>
        </div>
      )
    }}</Section>
  )
}
function RevenueTrendCard({ branchId, from, to }: { branchId?: string; from: string; to: string }) {
  const q = useApiQuery<SalesReport>('/reports/sales', { branchId, startDate: from, endDate: to })
  if (!q.data) return q.error ? <ErrorState title="Failed to load the revenue trend" detail={q.error.message} onRetry={() => void q.refresh()} /> : <LoadingState />
  const r = q.data
  return (
    <div className={cardCls}>
      <div className="mb-2 flex items-start justify-between gap-3">
        <div><h3 className="text-lg font-bold">Revenue trend</h3><p className="text-sm text-neutral-500">Daily sales in the period</p></div>
        <div className="text-right"><p className="text-[26px] font-bold leading-tight tabular-nums">{money(r.summary.totalRevenue)}</p><p className="text-sm font-semibold text-emerald-700 dark:text-emerald-400">{r.summary.totalTransactions} transactions</p></div>
      </div>
      {r.revenueTrend.length === 0 ? <p className="py-8 text-center text-sm text-neutral-500">No sales in this range</p> : <AreaTrend data={r.revenueTrend} label="Revenue trend" />}
    </div>
  )
}

function TopProductsCard({ branchId, from, to }: { branchId?: string; from: string; to: string }) {
  const q = useApiQuery<SalesReport>('/reports/sales', { branchId, startDate: from, endDate: to })
  return q.data ? <TopProducts items={q.data.topProducts} /> : q.error ? <ErrorState title="Failed to load top products" detail={q.error.message} onRetry={() => void q.refresh()} /> : <LoadingState />
}

function NeedsAttentionCard({ branchId, from, to }: { branchId?: string; from: string; to: string }) {
  const q = useApiQuery<InventoryReport>('/reports/inventory', { branchId, startDate: from, endDate: to })
  return q.data ? <NeedsAttention items={q.data.items} /> : q.error ? <ErrorState title="Failed to load stock alerts" detail={q.error.message} onRetry={() => void q.refresh()} /> : <LoadingState />
}

/** The best sellers of the period, ranked, with units and revenue. */
function TopProducts({ items }: { items: SalesReport['topProducts'] }) {
  const top = items.slice(0, 5)
  return (
    <div className={cardCls}>
      <h3 className="mb-2 text-base font-bold">Top products</h3>
      {top.length === 0 ? <p className="py-4 text-center text-sm text-neutral-500">No sales in this range</p> : (
        <ol className="divide-y divide-neutral-200 dark:divide-neutral-800">
          {top.map((p, i) => (
            <li key={p.productId} className="flex items-center gap-3 py-3">
              <span className="w-4 text-xs text-neutral-400">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{p.productName}</span>
              <span className="shrink-0 text-xs text-neutral-500">{p.quantity} units</span>
              <span className="w-16 shrink-0 text-right text-sm font-bold tabular-nums">{money(p.revenue)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

const PAY_ROWS = [['UNPAID', 'Unpaid', '#ef4444'], ['PAID', 'Paid', '#22b573'], ['PARTIAL', 'Partial', '#f79009']] as const

/** Invoices of the period by payment status: a split bar, with count and value per status. */
function PaymentStatus({ branchId, from, to }: { branchId?: string; from: string; to: string }) {
  const q = useApiQuery<PaginatedSales | Sale[]>('/sales', { branchId, startDate: from, endDate: to, limit: 500 })
  const sales = q.data ? (Array.isArray(q.data) ? q.data : q.data.items) : []
  const rows = PAY_ROWS.map(([key, label, color]) => {
    const own = sales.filter((s) => s.status !== 'PENDING' && s.paymentStatus === key)
    return { label, color, count: own.length, value: own.reduce((n, s) => n + s.grandTotal, 0) }
  })
  const total = rows.reduce((n, r) => n + r.count, 0)
  return (
    <div className={cardCls}>
      <h3 className="text-base font-bold">Payment status</h3>
      <p className="mb-3 text-xs text-neutral-500">{q.data ? `${total} invoices this period` : 'Loading…'}</p>
      <div className="mb-4 flex h-3 overflow-hidden rounded-full bg-neutral-100 dark:bg-neutral-800" role="img" aria-label="Invoices by payment status">
        {total > 0 && rows.map((r) => r.count > 0 && <div key={r.label} style={{ width: `${(r.count / total) * 100}%`, background: r.color }} />)}
      </div>
      <ul className="space-y-3 text-sm">
        {rows.map((r) => (
          <li key={r.label} className="flex items-center gap-2.5">
            <i className="size-2.5 shrink-0 rounded-full" style={{ background: r.color }} />
            <span className="flex-1">{r.label}</span>
            <span className="text-xs text-neutral-500">{r.count} invoices</span>
            <span className="w-20 text-right font-bold tabular-nums">{money(r.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function InventorySection({ branchId, from, to, canExport }: { branchId?: string; from: string; to: string; canExport: boolean }) {
  const q = useApiQuery<InventoryReport>('/reports/inventory', { branchId, startDate: from, endDate: to })
  const exportBtn = canExport && <button className={btn} disabled={!q.data} onClick={() => q.data && saveCsv('inventory-report.csv', q.data.items.map((i) => ({ Product: i.productName, Unit: i.unit, Stock: i.totalQuantity, 'Low stock': i.isLowStock ? 'Yes' : 'No', 'Nearest expiry': i.nearestExpiryDate ?? '' })))}>Export CSV</button>
  return (
    <Section title="Inventory" q={q} what="the inventory report" action={exportBtn}>{(r) => {
      return (
        <div className="space-y-4">
          <dl className="grid grid-cols-2 gap-2 xl:grid-cols-4">
            <Stat title="Total Cost Value" value={money(r.summary.totalCostValue)} /><Stat title="Total Trade Value" value={money(r.summary.totalRetailValue)} />
            <Stat title="Low Stock Items" value={r.summary.lowStockCount} /><Stat title="Out of Stock" value={r.summary.outOfStockCount} />
          </dl>
        </div>
      )
    }}</Section>
  )
}

/** Products that are out of stock or running low, with a link to the full inventory. */
function NeedsAttention({ items }: { items: InventoryReport['items'] }) {
  const flagged = items.filter((i) => i.totalQuantity <= 0 || i.isLowStock).sort((a, b) => a.totalQuantity - b.totalQuantity)
  return (
    <div className={cardCls}>
      <div className="mb-1 flex items-center justify-between"><h3 className="text-base font-bold">Needs attention</h3><Link to="/inventory" className="text-sm font-semibold text-teal-700">Inventory &gt;</Link></div>
      {flagged.length === 0 ? <p className="py-4 text-center text-sm text-neutral-500">All products are in stock</p> : (
        <ul className="max-h-80 divide-y divide-neutral-200 overflow-y-auto overscroll-contain dark:divide-neutral-800" aria-label="Products needing attention">
          {flagged.map((i) => {
            const out = i.totalQuantity <= 0
            return (
              <li key={i.productId} className="flex items-center gap-3 py-3">
                <span className="flex shrink-0 gap-1" aria-hidden>{[0, 1, 2, 3].map((d) => <i key={d} className={`size-2.5 rounded-full ${out || d < 2 ? (out ? 'bg-red-500' : 'bg-amber-500') : 'bg-neutral-200 dark:bg-neutral-700'}`} />)}</span>
                <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{i.productName}</span><span className="text-xs text-neutral-500">{out ? 'No stock' : `${i.totalQuantity} ${i.unit} left`}</span></span>
                <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${out ? 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300' : 'bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300'}`}>{out ? 'Out' : 'Low'}</span>
              </li>
            )
          })}
        </ul>
      )}
    </div>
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
