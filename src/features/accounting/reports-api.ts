export type CashFlowRow = { sourceType: string; label: string; inflow: number; outflow: number; net: number }
export type CashFlow = { openingCash: number; sections: { section: string; label: string; rows: CashFlowRow[] }[]; totalInflow: number; totalOutflow: number; netChange: number; closingCash: number }
export type BalanceRow = { accountId: string; accountCode?: string; accountName: string; amount: number }
export type BalanceSheet = { assets: BalanceRow[]; totalAssets: number; liabilities: BalanceRow[]; totalLiabilities: number; equity: BalanceRow[]; totalEquity: number; netIncome: number; isBalanced: boolean }
export type ProfitLoss = { revenue: BalanceRow[]; totalRevenue: number; expenses: BalanceRow[]; totalExpenses: number; netIncome: number }
export type ProfitGroupBy = 'customer' | 'vendor' | 'manufacturer' | 'orderBooker' | 'city' | 'territory' | 'product'
export type BreakdownRow = { key: string; label: string; invoices: number; netUnits: number; netSales: number; cogs: number; grossProfit: number }
export type Breakdown = { rows: BreakdownRow[]; totals: { invoices: number; netUnits: number; netSales: number; cogs: number; grossProfit: number } }
export type ProfitStatement = {
  manufacturerName?: string; excludeReturns: boolean; grossSales: number; salesTax: number; returns: number; netSales: number; openingStock: number; purchases: number; totalStock: number
  closingStock: number; cogs: number; grossProfit: number; totalExpenses: number; bonusClaimedCp: number; bonusNotClaimedCp: number; discountClaimed: number; discountNotClaimed: number; otherIncome?: number; netProfit: number
}

export const GROUPS: { value: ProfitGroupBy; label: string; column: string }[] = [
  { value: 'customer', label: 'Customer', column: 'Customer' }, { value: 'vendor', label: 'Vendor', column: 'Vendor' },
  { value: 'manufacturer', label: 'Manufacturer', column: 'Manufacturer' }, { value: 'orderBooker', label: 'Order booker', column: 'Order booker' },
  { value: 'city', label: 'City', column: 'City' }, { value: 'territory', label: 'Territory', column: 'Territory' }, { value: 'product', label: 'Product', column: 'Product' },
]

/** Receipts and payments: the activities that moved cash in / out, largest first. */
export function cashFlowSides(cf: CashFlow) {
  const flat = cf.sections.flatMap((s) => s.rows)
  return { receipts: flat.filter((r) => r.inflow > 0).sort((a, b) => b.inflow - a.inflow), payments: flat.filter((r) => r.outflow > 0).sort((a, b) => b.outflow - a.outflow) }
}

/** Gross profit as a share of net sales, one decimal; a dash when there were no sales to measure against. */
export const profitPercent = (grossProfit: number, netSales: number) => (netSales > 0 ? `${((grossProfit / netSales) * 100).toFixed(1)}%` : '—')

/** 1,235 style whole amount; negatives in brackets like the printed statement. */
export const bracket = (n: number) => { const t = Math.abs(n).toFixed(0); return n <= -0.5 ? `(${t})` : t }

/** Totals of the rows shown: the server's own when every row is shown (its invoice count is distinct), else the sum of the rows after a search. */
export function breakdownTotals(b: Breakdown, shown: BreakdownRow[]) {
  if (shown.length === b.rows.length) return { ...b.totals, invoices: String(b.totals.invoices), allShown: true }
  const sum = (pick: (r: BreakdownRow) => number) => shown.reduce((n, r) => n + pick(r), 0)
  return { invoices: '—', netUnits: sum((r) => r.netUnits), netSales: sum((r) => r.netSales), cogs: sum((r) => r.cogs), grossProfit: sum((r) => r.grossProfit), allShown: false }
}

export function statementQuery(p: { branchId?: string | null; from: string; to: string; manufacturerId?: string; excludeReturns: boolean }): string {
  const q = new URLSearchParams({ from: p.from, to: p.to })
  if (p.branchId) q.set('branchId', p.branchId)
  if (p.manufacturerId) q.set('manufacturerId', p.manufacturerId)
  if (p.excludeReturns) q.set('excludeReturns', 'true')
  return q.toString()
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const todayISO = () => iso(new Date())
export const daysAgoISO = (n: number) => iso(new Date(Date.now() - n * 86400000))

export type SheetGroup = { title: string; rows: { key: string; name: string; amount: number }[]; subtotalLabel: string }

/** The balance sheet rows under their headings: Current / Fixed assets, Current / Long-term liabilities, Equity (with the period's net income). */
export function balanceSheetSides(b: BalanceSheet) {
  const sum = (rows: { amount: number }[]) => Math.round(rows.reduce((n, r) => n + r.amount, 0) * 100) / 100
  const rowsOf = (rows: BalanceRow[]) => rows.map((r) => ({ key: r.accountId, name: r.accountName, amount: r.amount }))
  const inCodes = (r: BalanceRow, codes: string[]) => !!r.accountCode && codes.includes(r.accountCode)
  const groups = (list: SheetGroup[]) => list.filter((g) => g.rows.length > 0)
  const assets = groups([
    { title: 'Current Assets', rows: rowsOf(b.assets.filter((r) => !inCodes(r, ['1500']))), subtotalLabel: 'Total Current Assets' },
    { title: 'Fixed Assets', rows: rowsOf(b.assets.filter((r) => inCodes(r, ['1500']))), subtotalLabel: 'Total Fixed Assets' },
  ])
  const liabilities = groups([
    { title: 'Current Liabilities', rows: rowsOf(b.liabilities.filter((r) => !inCodes(r, ['2300']))), subtotalLabel: 'Total Current Liabilities' },
    { title: 'Long-term Liabilities', rows: rowsOf(b.liabilities.filter((r) => inCodes(r, ['2300']))), subtotalLabel: 'Total Long-term Liabilities' },
  ])
  const equity = groups([{ title: 'Equity', rows: [...rowsOf(b.equity), ...(b.netIncome !== 0 ? [{ key: 'net-income', name: 'Net income (current period)', amount: b.netIncome }] : [])], subtotalLabel: 'Total Equity' }])
  return { left: assets, leftTotal: b.totalAssets, right: [...liabilities, ...equity], rightTotal: Math.round((b.totalLiabilities + b.totalEquity + b.netIncome) * 100) / 100, sum }
}
