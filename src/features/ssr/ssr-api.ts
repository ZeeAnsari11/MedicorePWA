import { moneyAmount, wholeAmount } from '@/lib/money'
import { karachiDay, monthStart } from '../claims/claims-api'

export type SsrView = 'manufacturer' | 'vendor' | 'product' | 'grouped'
export type SsrRow = {
  key: string; label: string; kind: 'manufacturer' | 'vendor' | 'product' | 'batch' | 'customer'
  opening: number; purchased: number; totalStock: number; grossSale: number; bonus: number; bonusClaimed: 'yes' | 'no' | 'vendor' | null; bonusClaimedQty?: number; discountClaimed: 'yes' | 'no' | null; discountClaimedAmount?: number
  netSale: number; netSaleValue: number; closingQty: number; closingValue: number; closingValueCp: number
  pack?: string; rate?: number; cpRate?: number; prevNetSales?: number | null; changePct?: number | null
  children?: SsrRow[]; batches?: SsrRow[]
}
export type SsrReport = {
  view: SsrView; returnsAttribution: 'RETURN_DATE' | 'SALE_DATE'; canViewCost: boolean; totals: SsrRow; rows: SsrRow[]; page: number; pageSize: number; totalRows: number; warnings: string[]
}
export type SsrInvoice = { id: string; invoiceNumber: string; date: string; customerName: string; voided: boolean; unitsSold: number; value: number; unitsReturned: number; returnsValue: number; batches: { batchNumber: string; quantity: number }[] }

export const VIEWS: { key: SsrView; label: string }[] = [
  { key: 'manufacturer', label: 'Manufacturer' }, { key: 'vendor', label: 'Vendor' }, { key: 'product', label: 'Product' }, { key: 'grouped', label: 'Manufacturer > Vendor > Product' },
]

const lastDayOfMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
export function ssrPresets(now = Date.now()): { key: string; label: string; from: string; to: string }[] {
  const today = karachiDay(0, now)
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7))
  const ly = m === 1 ? y - 1 : y, lm = m === 1 ? 12 : m - 1
  return [
    { key: 'today', label: 'Today', from: today, to: today },
    { key: 'yesterday', label: 'Yesterday', from: karachiDay(-1, now), to: karachiDay(-1, now) },
    { key: '7d', label: 'Last 7 days', from: karachiDay(-6, now), to: today },
    { key: '30d', label: 'Last 30 days', from: karachiDay(-29, now), to: today },
    { key: 'month', label: 'This month', from: monthStart(today), to: today },
    { key: 'lastMonth', label: 'Last month', from: `${ly}-${String(lm).padStart(2, '0')}-01`, to: lastDayOfMonth(ly, lm) },
    { key: 'year', label: 'This year', from: `${y}-01-01`, to: today },
  ]
}

export type SsrCol = { key: string; label: string; sortKey?: string; cost?: boolean; compare?: boolean }
export const COLS: SsrCol[] = [
  { key: 'pack', label: 'Pack' }, { key: 'rate', label: 'Rate (TP)' },
  { key: 'opening', label: 'Opening Qty', sortKey: 'opening' }, { key: 'purchased', label: 'Pur Qty', sortKey: 'purchased' }, { key: 'totalStock', label: 'Total Stock', sortKey: 'totalStock' },
  { key: 'grossSale', label: 'Gross Sale', sortKey: 'grossSale' }, { key: 'bonus', label: 'Bonus' }, { key: 'bonusClaimed', label: 'Bonus Claimed' }, { key: 'discountClaimed', label: 'Discount Claimed' },
  { key: 'netSale', label: 'Net Sale', sortKey: 'netSale' }, { key: 'netSaleValue', label: 'Net Sale Value', sortKey: 'netSaleValue' },
  { key: 'closingQty', label: 'Closing Qty', sortKey: 'closingQty' }, { key: 'closingValue', label: 'Closing Stock (TP)', sortKey: 'closingValue' },
  { key: 'closingValueCp', label: 'Closing Stock (CP)', sortKey: 'closingValueCp', cost: true },
  { key: 'prevNetSales', label: 'Prev. net sales', sortKey: 'prevNetSales', compare: true }, { key: 'changePct', label: 'Change', sortKey: 'changePct', compare: true },
]

/** Columns that exist for this report (cost and comparison columns are conditional). */
export const columnsFor = (report: Pick<SsrReport, 'canViewCost' | 'totals'>) => COLS.filter((c) => (!c.cost || report.canViewCost) && (!c.compare || report.totals.prevNetSales !== undefined))
export const ssrColumnKeys = (report: Pick<SsrReport, 'canViewCost' | 'totals'>) => columnsFor(report).map((c) => c.key)

const qty = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 })
const money = (n: number | null | undefined) => (n === null || n === undefined ? '-' : wholeAmount(n))
const yes = (v: string | null) => (v === 'yes' ? 'Yes' : v === 'no' ? 'No' : v === 'vendor' ? 'Vendor' : '')

/** One cell of a row as text (the same figures the web table shows). */
export function cellText(key: string, r: SsrRow): string {
  switch (key) {
    case 'pack': return r.pack || ''
    case 'rate': return r.rate === undefined ? '' : r.cpRate === undefined ? moneyAmount(r.rate) : `${moneyAmount(r.rate)} · CP ${moneyAmount(r.cpRate)}`
    case 'opening': return qty(r.opening)
    case 'purchased': return qty(r.purchased)
    case 'totalStock': return qty(r.totalStock)
    case 'grossSale': return qty(r.grossSale)
    case 'bonus': return qty(r.bonus)
    case 'bonusClaimed': return r.bonusClaimed === 'no' && (r.bonusClaimedQty ?? 0) > 0.0001 ? `Yes (${qty(r.bonusClaimedQty!)})` : yes(r.bonusClaimed)
    case 'discountClaimed': return r.discountClaimed === 'yes' ? 'Yes' : r.discountClaimed === 'no' ? ((r.discountClaimedAmount ?? 0) > 0.005 ? `Yes (${money(r.discountClaimedAmount)})` : 'No') : ''
    case 'netSale': return qty(r.netSale)
    case 'netSaleValue': return money(r.netSaleValue)
    case 'closingQty': return qty(r.closingQty)
    case 'closingValue': return money(r.closingValue)
    case 'closingValueCp': return money(r.closingValueCp)
    case 'prevNetSales': return money(r.prevNetSales)
    case 'changePct': return r.changePct === null || r.changePct === undefined ? '-' : `${r.changePct >= 0 ? '▲' : '▼'} ${Math.abs(r.changePct)}%`
    default: return ''
  }
}

export function ssrParams(p: { from: string; to: string; branchId?: string | null; salesmanIds: string[]; view: SsrView; sort: string; search: string; page: number }): Record<string, string | undefined> {
  return { from: p.from, to: p.to, branchId: p.branchId || undefined, salesmanIds: p.salesmanIds.join(',') || undefined, view: p.view, sort: p.sort, search: p.search.trim() || undefined, page: p.view === 'product' ? String(p.page) : undefined }
}

export const ssrQuery = (params: Record<string, string | undefined>) => {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v)
  return q.toString()
}
