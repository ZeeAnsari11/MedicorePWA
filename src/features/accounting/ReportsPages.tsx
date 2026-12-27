import { FilterPanel, FilterToggle } from '@/components/ui/FilterPanel'
import { roundMoney, wholeAmount } from '@/lib/money'
import { useMemo, useState } from 'react'
import { DataNotice } from '@/components/ui/DataNotice'
import { btn, btnPrimary, cardCls, inputCls } from '@/components/ui/Modal'
import { ReportButton } from '@/components/ui/ReportButton'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States'
import { useOnline } from '@/hooks/useOnline'
import { useApiQuery, type ApiQuery } from '@/offline/query'
import type { ManufacturerRow } from '../products/api'
import { openPdf } from '../sales/openPdf'
import { useBranchScope } from '../shared/branch'
import { balanceSheetSides, bracket, breakdownTotals, cashFlowSides, daysAgoISO, GROUPS, profitPercent, statementQuery, todayISO, type BalanceRow, type SheetGroup, type BalanceSheet, type Breakdown, type CashFlow, type ProfitGroupBy, type ProfitLoss, type ProfitStatement } from './reports-api'
import { Select } from '@/components/ui/Select'

const money = wholeAmount

function Head({ title, description }: { title: string; description: string }) {
  return <div className="flex items-start justify-between gap-2"><div><h1 className="text-xl font-semibold">{title}</h1><p className="text-sm text-neutral-500">{description}</p></div><FilterToggle /></div>
}

/** Shared loading / error / stale-copy handling of a report. */
function Report<T>({ q, what, children }: { q: ApiQuery<T>; what: string; children: (d: T) => React.ReactNode }) {
  return (
    <>
      <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />
      {q.error && !q.data ? <ErrorState title={`Failed to load ${what}`} detail={q.error.message} onRetry={() => void q.refresh()} />
        : q.data ? children(q.data) : <LoadingState />}
    </>
  )
}

function Stats({ items }: { items: [string, string, string?][] }) {
  return <dl className="grid grid-cols-2 gap-2 xl:grid-cols-4">{items.map(([k, v, h]) => <div key={k} className={cardCls}><dt className="text-xs uppercase tracking-wide text-neutral-500">{k}</dt><dd className="truncate text-xl font-semibold tabular-nums">{v}</dd>{h && <p className="text-xs text-neutral-500">{h}</p>}</div>)}</dl>
}

function Table({ title, rows, totalLabel, total }: { title: string; rows: { key: string; label: string; amount: number }[]; totalLabel: string; total: number }) {
  return (
    <div className={cardCls}>
      <h2 className="mb-2 text-base font-semibold">{title}</h2>
      <ul className="divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
        {rows.length === 0 && <li className="py-2 text-neutral-500">Nothing in this period.</li>}
        {rows.map((r) => <li key={r.key} className="flex justify-between gap-2 py-2"><span className="min-w-0">{r.label}</span><span className="tabular-nums">{money(r.amount)}</span></li>)}
        <li className="flex justify-between gap-2 py-2 font-bold"><span>{totalLabel}</span><span className="tabular-nums">{money(total)}</span></li>
      </ul>
    </div>
  )
}

const accountRows = (rows: BalanceRow[]) => rows.map((r) => ({ key: r.accountId, label: r.accountName, amount: r.amount }))

export function CashFlowPage() {
  const scope = useBranchScope()
  const [range, setRange] = useState({ from: '', to: '' })
  const q = useApiQuery<CashFlow>('/accounting/reports/cash-flow', { branchId: scope ?? undefined, startDate: range.from || undefined, endDate: range.to || undefined })
  const dated = !!(range.from || range.to)
  return (
    <section className="space-y-4">
      <Head title="Cash Flow" description="Cash and bank money in and out, grouped by what moved it." />
      <FilterPanel activeCount={dated ? 1 : 0}>
        <div className="grid grid-cols-2 gap-2">
          <input className={inputCls} type="date" aria-label="From date" value={range.from} max={range.to || undefined} onChange={(e) => setRange({ from: e.target.value, to: range.to && e.target.value > range.to ? e.target.value : range.to })} />
          <input className={inputCls} type="date" aria-label="To date" value={range.to} min={range.from || undefined} onChange={(e) => setRange({ ...range, to: e.target.value })} />
          <button className={`${btn} col-span-2`} disabled={!dated} onClick={() => setRange({ from: '', to: '' })}>Clear filters</button>
        </div>
      </FilterPanel>
      <Report q={q} what="the cash flow">{(cf) => {
        const { receipts, payments } = cashFlowSides(cf)
        return (
          <>
            <div className="flex justify-end">
              <ReportButton title="Cash Flow" subtitle={dated ? `${range.from || 'start'} to ${range.to || 'today'}` : 'All dates'}
                summary={[['Opening cash', money(cf.openingCash)], ['Cash in', money(cf.totalInflow)], ['Cash out', money(cf.totalOutflow)], ['Closing cash', money(cf.closingCash)]]}
                rows={[
                  ...receipts.map((r) => ({ Type: 'Receipts', Activity: r.label, Amount: money(r.inflow) })),
                  ...payments.map((r) => ({ Type: 'Payments', Activity: r.label, Amount: money(r.outflow) })),
                ]} />
            </div>
            <Stats items={[['Opening cash', money(cf.openingCash), dated && range.from ? `Before ${range.from}` : 'Start'], ['Cash in', money(cf.totalInflow)], ['Cash out', money(cf.totalOutflow)], ['Closing cash', money(cf.closingCash), range.to ? `End of ${range.to}` : 'Today']]} />
            <p className="text-xs text-neutral-500">Cash and Bank accounts together. Voided entries are reversed, not hidden.</p>
            <div className="grid gap-4 lg:grid-cols-2">
              <Table title="Receipts" rows={receipts.map((r) => ({ key: r.sourceType, label: r.label, amount: r.inflow }))} totalLabel="Total receipts" total={cf.totalInflow} />
              <Table title="Payments" rows={payments.map((r) => ({ key: r.sourceType, label: r.label, amount: r.outflow }))} totalLabel="Total payments" total={cf.totalOutflow} />
            </div>
          </>
        )
      }}</Report>
    </section>
  )
}

function SheetSide({ title, groups, totalLabel, total, sum }: { title: string; groups: SheetGroup[]; totalLabel: string; total: number; sum: (rows: { amount: number }[]) => number }) {
  return (
    <div className="flex min-w-0 flex-col p-3">
      <h2 className="mb-2 border-b border-neutral-300 pb-1 text-sm font-semibold dark:border-neutral-700">{title}</h2>
      <div className="flex-1 space-y-3">
        {groups.length === 0 ? <p className="text-xs text-neutral-500">Nothing recorded.</p> : groups.map((g) => (
          <div key={g.title}>
            <p className="mb-1 text-xs font-semibold">{g.title}</p>
            <ul className="divide-y divide-neutral-200 text-xs dark:divide-neutral-800">
              {g.rows.map((r) => <li key={r.key} className="flex justify-between gap-2 py-1"><span className="min-w-0 break-words">{r.name}</span><span className="shrink-0 tabular-nums">{money(r.amount)}</span></li>)}
              <li className="flex justify-between gap-2 py-1 font-medium"><span className="min-w-0 break-words">{g.subtotalLabel}</span><span className="shrink-0 tabular-nums">{money(sum(g.rows))}</span></li>
            </ul>
          </div>
        ))}
      </div>
      <div className="mt-3 flex justify-between gap-2 border-t-2 border-neutral-400 pt-2 text-sm font-semibold dark:border-neutral-600"><span className="min-w-0 break-words">{totalLabel}</span><span className="shrink-0 tabular-nums">{money(total)}</span></div>
    </div>
  )
}

/** Assets on the left, Liabilities and Equity on the right, each under its own heading, totals level at the bottom. */
function BalanceSheetSides({ b }: { b: BalanceSheet }) {
  const s = balanceSheetSides(b)
  return (
    <div className={`${cardCls} grid grid-cols-2 divide-x divide-neutral-300 !p-0 dark:divide-neutral-700`}>
      <SheetSide title="Assets" groups={s.left} totalLabel="Total Assets" total={s.leftTotal} sum={s.sum} />
      <SheetSide title="Liabilities & Equity" groups={s.right} totalLabel="Total Liabilities & Equity" total={s.rightTotal} sum={s.sum} />
    </div>
  )
}

export function BalanceSheetPage() {
  const scope = useBranchScope()
  const [asOf, setAsOf] = useState(todayISO())
  const q = useApiQuery<BalanceSheet>('/accounting/reports/balance-sheet', { branchId: scope ?? undefined, asOfDate: asOf || undefined })
  return (
    <section className="space-y-4">
      <Head title="Balance Sheet" description="Assets, liabilities, and equity as of a date." />
      <FilterPanel activeCount={asOf !== todayISO() ? 1 : 0}>
        <div className="flex gap-2"><input className={inputCls} type="date" aria-label="As of date" value={asOf} onChange={(e) => setAsOf(e.target.value)} /><button className={btn} disabled={asOf === todayISO()} onClick={() => setAsOf(todayISO())}>Clear filters</button></div>
      </FilterPanel>
      <Report q={q} what="balance sheet">{(b) => (
        <>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <ReportButton title={`Balance Sheet as of ${asOf}`} rows={[
              ...b.assets.map((r) => ({ Section: 'Assets', Account: r.accountName, Amount: roundMoney(r.amount) })),
              { Section: 'Assets', Account: 'Total assets', Amount: roundMoney(b.totalAssets) },
              ...b.liabilities.map((r) => ({ Section: 'Liabilities', Account: r.accountName, Amount: roundMoney(r.amount) })),
              { Section: 'Liabilities', Account: 'Total liabilities', Amount: roundMoney(b.totalLiabilities) },
              ...b.equity.map((r) => ({ Section: 'Equity', Account: r.accountName, Amount: roundMoney(r.amount) })),
              { Section: 'Equity', Account: 'Net income (included in equity)', Amount: roundMoney(b.netIncome) },
              { Section: 'Equity', Account: 'Total equity', Amount: roundMoney(b.totalEquity) },
            ]} />
            <span className={`rounded-full border px-3 py-1 text-xs ${b.isBalanced ? 'border-neutral-300 dark:border-neutral-600' : 'border-red-500 text-red-600'}`}>{b.isBalanced ? 'Balanced (Assets = Liabilities + Equity)' : 'Out of balance'}</span>
          </div>
          <BalanceSheetSides b={b} />
        </>
      )}</Report>
    </section>
  )
}

export function ProfitLossPage() {
  const scope = useBranchScope()
  const [from, setFrom] = useState(daysAgoISO(30))
  const [to, setTo] = useState(todayISO())
  const [groupBy, setGroupBy] = useState<ProfitGroupBy | null>(null)
  const [margin, setMargin] = useState(false)
  const changed = from !== daysAgoISO(30) || to !== todayISO()
  const group = GROUPS.find((g) => g.value === groupBy)
  const mode = (g: ProfitGroupBy | null, m: boolean) => { setGroupBy(g); setMargin(m) }
  const pill = (active: boolean) => `shrink-0 rounded-full border px-3 py-1 text-sm ${active ? 'border-teal-700 bg-teal-700 text-white' : 'border-neutral-300 text-neutral-600 dark:border-neutral-700 dark:text-neutral-400'}`
  return (
    <section className="space-y-4">
      <Head title="Profit & Loss" description="Revenue vs expenses, or gross profit by customer, vendor, manufacturer, order booker, city, territory or product, for a date range." />
      <FilterPanel activeCount={changed ? 1 : 0}>
        <div className="grid grid-cols-2 gap-2">
          <input className={inputCls} type="date" aria-label="From date" value={from} onChange={(e) => { setFrom(e.target.value); if (e.target.value > to) setTo(e.target.value) }} />
          <input className={inputCls} type="date" aria-label="To date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
          <button className={`${btn} col-span-2`} disabled={!changed} onClick={() => { setFrom(daysAgoISO(30)); setTo(todayISO()) }}>Clear filters</button>
        </div>
      </FilterPanel>
      <div className="flex gap-2 overflow-x-auto pb-1">
        <button className={pill(!groupBy && !margin)} onClick={() => mode(null, false)}>Statement</button>
        <button className={pill(margin)} onClick={() => mode(null, true)}>Margin statement</button>
        {GROUPS.map((g) => <button key={g.value} className={pill(groupBy === g.value)} onClick={() => mode(g.value, false)}>By {g.label.toLowerCase()}</button>)}
      </div>
      {margin ? <MarginStatement branchId={scope} from={from} to={to} />
        : group ? <BreakdownView branchId={scope} group={group} from={from} to={to} />
        : <PlStatement branchId={scope} from={from} to={to} />}
    </section>
  )
}

function PlStatement({ branchId, from, to }: { branchId: string | null; from: string; to: string }) {
  const q = useApiQuery<ProfitLoss>('/accounting/reports/profit-loss', { branchId: branchId ?? undefined, startDate: from, endDate: to })
  return (
    <Report q={q} what="profit & loss">{(p) => (
      <div className="grid gap-4 lg:grid-cols-2">
        <Table title="Revenue" rows={accountRows(p.revenue)} totalLabel="Total Revenue" total={p.totalRevenue} />
        <Table title="Expenses" rows={accountRows(p.expenses)} totalLabel="Total Expenses" total={p.totalExpenses} />
        <div className="lg:col-span-2"><Stats items={[['Net Income', money(p.netIncome)]]} /></div>
      </div>
    )}</Report>
  )
}

function BreakdownView({ branchId, group, from, to }: { branchId: string | null; group: (typeof GROUPS)[number]; from: string; to: string }) {
  const [search, setSearch] = useState('')
  const q = useApiQuery<Breakdown>('/reports/profit-breakdown', { groupBy: group.value, from, to, branchId: branchId ?? undefined })
  const shown = useMemo(() => { const t = search.trim().toLowerCase(); return (q.data?.rows ?? []).filter((r) => !t || r.label.toLowerCase().includes(t)) }, [q.data, search])
  return (
    <Report q={q} what="the profit breakdown">{(b) => {
      const t = breakdownTotals(b, shown)
      return (
        <div className={`${cardCls} space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold">Gross profit by {group.label.toLowerCase()}</h2>
            <ReportButton title={`Gross profit by ${group.label.toLowerCase()}`} subtitle={`${from} to ${to}`} totalColumns={['Units', 'Net sales', 'Cost', 'Gross profit']}
              summary={[['Profit', profitPercent(t.grossProfit, t.netSales)]]}
              rows={shown.map((r) => ({ [group.column]: r.label, Invoices: r.invoices, Units: r.netUnits, 'Net sales': Math.round(r.netSales), Cost: Math.round(r.cogs), 'Gross profit': Math.round(r.grossProfit), Profit: profitPercent(r.grossProfit, r.netSales) }))} />
          </div>
          <p className="text-xs text-neutral-500">Gross profit = net sales after returns, excluding tax, less the purchase cost of what was sold. Profit = gross profit as a percentage of net sales.</p>
          <input className={inputCls} type="search" aria-label={`Search ${group.label.toLowerCase()}`} placeholder={`Search ${group.label.toLowerCase()}...`} value={search} onChange={(e) => setSearch(e.target.value)} />
          {shown.length === 0 ? <EmptyState title="No sales in this period." /> : (
            <ul className="space-y-2">
              {shown.map((r, i) => (
                <li key={r.key} className="rounded-lg border border-neutral-200 p-2 text-sm dark:border-neutral-800">
                  <div className="flex items-start justify-between gap-2"><p className="min-w-0 font-medium"><span className="mr-1 text-neutral-500">{i + 1}.</span>{r.label}</p><b className="tabular-nums">{profitPercent(r.grossProfit, r.netSales)}</b></div>
                  <p className="mt-1 text-xs text-neutral-500">Invoices {r.invoices} · Units {r.netUnits} · Net sales {money(r.netSales)} · Cost {money(r.cogs)} · Gross profit {money(r.grossProfit)}</p>
                </li>
              ))}
            </ul>
          )}
          {b.rows.length > 0 && (
            <p className="rounded-md bg-neutral-100 px-3 py-2 text-sm tabular-nums dark:bg-neutral-900"><b>Total{t.allShown ? '' : ' (rows shown)'}</b> · Invoices <b>{t.invoices}</b> · Units <b>{t.netUnits}</b> · Net sales <b>{money(t.netSales)}</b> · Cost <b>{money(t.cogs)}</b> · Gross profit <b>{money(t.grossProfit)}</b> · Profit <b>{profitPercent(t.grossProfit, t.netSales)}</b></p>
          )}
        </div>
      )
    }}</Report>
  )
}

function Line({ label, amount, bold, sub, indent }: { label: string; amount?: number; bold?: boolean; sub?: boolean; indent?: boolean }) {
  return (
    <div className={`grid grid-cols-[1fr_5.5rem_5.5rem] gap-2 py-1 text-sm ${bold ? 'font-semibold' : ''} ${indent ? 'pl-4' : ''}`}>
      <span>{label}</span><span className="text-right tabular-nums">{sub && amount !== undefined ? bracket(amount) : ''}</span><span className="text-right tabular-nums">{!sub && amount !== undefined ? bracket(amount) : ''}</span>
    </div>
  )
}

/** The margin-wise Profit & Loss Statement: stock-based cost of goods, with its filters and a PDF printout. */
function MarginStatement({ branchId, from, to }: { branchId: string | null; from: string; to: string }) {
  const online = useOnline()
  const [manufacturerId, setManufacturerId] = useState('')
  const [excludeReturns, setExcludeReturns] = useState(false)
  const [pdfError, setPdfError] = useState<string | null>(null)
  const manufacturers = useApiQuery<ManufacturerRow[]>('/manufacturers')
  const p = { branchId, from, to, manufacturerId: manufacturerId || undefined, excludeReturns }
  const q = useApiQuery<ProfitStatement>(from <= to ? '/reports/profit-statement' : null, { from, to, branchId: branchId ?? undefined, manufacturerId: p.manufacturerId, excludeReturns: excludeReturns || undefined })
  return (
    <div className="space-y-3">
      <div className={`${cardCls} space-y-2`}>
        <label className="block text-sm">Company<Select className={inputCls} value={manufacturerId} onChange={(e) => setManufacturerId(e.target.value)}><option value="">All companies</option>{(manufacturers.data ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={excludeReturns} onChange={(e) => setExcludeReturns(e.target.checked)} />Exclude sale return from net sales</label>
        <button className={btnPrimary} disabled={!online || from > to} onClick={() => { setPdfError(null); openPdf(`/reports/profit-statement/pdf?${statementQuery(p)}`).catch((e: Error) => setPdfError(e.message)) }}>Print / PDF</button>
        {pdfError && <p role="alert" className="text-sm text-red-600">{pdfError}</p>}
      </div>
      {from > to ? <p role="alert" className="text-sm text-red-600">"From" must be on or before "To"</p> : (
        <Report q={q} what="the profit & loss statement">{(s) => (
          <div className={cardCls}>
            <p className="mb-3 text-xs text-neutral-500">Net Sales does not include sales tax. Stock is valued at batch purchase price; cost of goods sold = opening stock + purchases - closing stock.{s.manufacturerName ? ` Limited to ${s.manufacturerName}; expenses are not filtered by company.` : ''}</p>
            <Line label="Net Sales Gross" amount={s.grossSales} bold />
            <Line label="SalesTax Amount" amount={s.salesTax} indent />
            {!s.excludeReturns && <Line label="Sale Returns" amount={s.returns} indent />}
            <Line label="Net Sales (A)" amount={s.netSales} bold />
            <div className="my-2 border-t border-neutral-200 dark:border-neutral-800" />
            <Line label="Opening Stock (B)" amount={s.openingStock} sub indent />
            <Line label="Stock Purchases (C)" amount={s.purchases} sub indent />
            <Line label="Total Stock B+C (D)" amount={s.totalStock} sub bold indent />
            <Line label="Closing Stock (E)" amount={s.closingStock} sub indent />
            <Line label="Total Cost Of Goods Sold D-E (F)" amount={s.cogs} bold indent />
            <div className="my-2 border-t border-neutral-200 dark:border-neutral-800" />
            <Line label="Gross Profit A-F (G)" amount={s.grossProfit} bold />
            <Line label="Total Expenses (H)" amount={s.totalExpenses} bold />
            <Line label="Bonus Claimed (CP)" amount={s.bonusClaimedCp} bold />
            <Line label="Claimable Bonus (CP)" amount={s.bonusNotClaimedCp} bold />
            <Line label="Discount Claimed" amount={s.discountClaimed} bold />
            <Line label="Claimable Discounts" amount={s.discountNotClaimed} bold />
            <div className="my-2 border-t border-neutral-200 dark:border-neutral-800" />
            <Line label="Total Claim Value (ZZ)" amount={0} bold />
            <Line label="Total Other Income (CC)" amount={s.otherIncome ?? 0} bold />
            <Line label="Net Profit Before Tax G-H (I)" amount={s.netProfit} bold />
          </div>
        )}</Report>
      )}
    </div>
  )
}
