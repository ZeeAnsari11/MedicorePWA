export type DashboardSummary = {
  totals: { salesOrders: number; salesOrdersToday: number; salesAmount: number; salesAmountToday: number; purchaseOrders: number; purchaseOrdersToday: number; openInvoices: number }
  catalog: { manufacturers: number; vendors: number; products: number; customers: number; branches: number }
  branches: { branchId: string; branchName: string; salesOrders: number; salesOrdersToday: number; salesAmount: number; salesAmountToday: number; purchaseOrders: number; purchaseOrdersToday: number }[]
}
export type SalesReport = {
  summary: { totalRevenue: number; totalTransactions: number; averageOrderValue: number; totalTaxCollected: number }
  revenueTrend: { date: string; revenue: number; transactions: number }[]
  topProducts: { productId: string; productName: string; revenue: number; quantity: number }[]
  categoryBreakdown: { categoryName: string; revenue: number }[]
}
export type InventoryReport = {
  summary: { totalCostValue: number; totalRetailValue: number; lowStockCount: number; outOfStockCount: number }
  items: { productId: string; productName: string; unit: string; totalQuantity: number; isLowStock: boolean; nearestExpiryDate?: string }[]
  categoryBreakdown: { categoryName: string; totalQuantity: number }[]
  movementTrend: { date: string; purchaseIn: number; saleOut: number; adjustment: number }[]
}
export type Overview = { totalReceivable: number; totalPayable: number; cashAndBankBalance: number; netIncomeThisMonth: number }

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Dashboard periods: Today, This month, Last month, This year (this month is the default). */
export function dashboardPresets(now = new Date()): { key: string; label: string; from: string; to: string }[] {
  const y = now.getFullYear(), m = now.getMonth()
  return [
    { key: 'today', label: 'Today', from: iso(now), to: iso(now) },
    { key: 'month', label: 'This month', from: iso(new Date(y, m, 1)), to: iso(new Date(y, m + 1, 0)) },
    { key: 'lastMonth', label: 'Last month', from: iso(new Date(y, m - 1, 1)), to: iso(new Date(y, m, 0)) },
    { key: 'year', label: 'This year', from: iso(new Date(y, 0, 1)), to: iso(new Date(y, 11, 31)) },
  ]
}

/** The viewer's local days behind the "today" figures, as the instants the API expects. */
export function summaryRange(from?: string, to?: string): { todayStart: string; todayEnd: string } {
  const start = from ? new Date(`${from}T00:00:00`) : new Date()
  start.setHours(0, 0, 0, 0)
  const end = to ? new Date(`${to}T00:00:00`) : new Date()
  end.setHours(23, 59, 59, 999)
  return { todayStart: start.toISOString(), todayEnd: end.toISOString() }
}

/** The "today" figures read "today" only while the period picked is today. */
export const isTodayPeriod = (from?: string, to?: string, today = iso(new Date())) => !from || !to || (from === to && from === today)

/** Which dashboard sections a user sees (same permissions as the web). */
export function dashboardAccess(has: (k: string) => boolean) {
  return { summary: has('dashboard:read'), accounting: has('acc_overview:read'), sales: has('sales:read') && has('reports:read'), inventory: has('inventory:read') && has('reports:read') }
}

/** A card links to its screen only when the user may open it (`/customers` needs customers:read). */
export const canOpenHref = (has: (k: string) => boolean, href: string) => has(`${href.split('/').filter(Boolean).pop()}:read`)

export function csv(rows: Record<string, string | number>[]): string {
  if (rows.length === 0) return ''
  const headers = Object.keys(rows[0])
  return [headers.join(','), ...rows.map((r) => headers.map((h) => `"${String(r[h] ?? '').replace(/"/g, '""')}"`).join(','))].join('\n')
}
