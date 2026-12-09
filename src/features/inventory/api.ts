export type InventoryRollup = {
  productId: string
  productName: string
  unit: string
  barcode?: string
  totalQuantity: number
  minStockLevel?: number
  isLowStock: boolean
  nearestExpiryDate?: string
  /** Units on hand in batches already past expiry. */
  expiredQuantity?: number
  /** Only when the request gave a `from` date: stock at the start of that day, units received and units sold since. */
  openingQuantity?: number
  receivedQuantity?: number
  soldQuantity?: number
}

export type ProductVendorSummary = { productId: string; vendors: { vendorId: string; company: string; purchasePrice: number }[] }
export type BranchConfig = { id: string; isMain?: boolean; expiryAlertEnabled?: boolean; expiryAlertDays?: number }

export type StockFilter = 'all' | 'in-stock' | 'low' | 'out' | 'expired' | 'expiring'

/** The stock filter choices; "Expiring in X days" follows the branch's Configurations and is left out when switched off. */
export const stockFilters = (expiryDays: number, expiryEnabled: boolean): { value: StockFilter; label: string }[] => [
  { value: 'all', label: 'All stock' },
  { value: 'in-stock', label: 'In stock' },
  { value: 'low', label: 'Low stock' },
  { value: 'out', label: 'Out of stock' },
  { value: 'expired', label: 'Has expired stock' },
  ...(expiryEnabled ? [{ value: 'expiring' as const, label: `Expiring in ${expiryDays} days` }] : []),
]

const DAY_MS = 86_400_000

export const matchesStockFilter = (r: InventoryRollup, filter: StockFilter, expiryDays: number, now = Date.now()): boolean => {
  switch (filter) {
    case 'in-stock': return r.totalQuantity > 0
    case 'low': return r.isLowStock
    case 'out': return r.totalQuantity <= 0
    case 'expired': return !!r.expiredQuantity
    case 'expiring': {
      if (!r.nearestExpiryDate) return false
      const days = (new Date(r.nearestExpiryDate).getTime() - now) / DAY_MS
      return days >= 0 && days <= expiryDays
    }
    default: return true
  }
}

/** Days until a date (negative once past), rounded up as on the web. */
export const daysUntil = (dateIso: string, now = Date.now()) => Math.ceil((new Date(dateIso).getTime() - now) / DAY_MS)

/** The web's expiry badge, as text and a tone: expired, within the warning window, within 90 days, or fine. */
export function expiryState(dateIso: string, warnDays = 30, now = Date.now()): { label: string; tone: 'expired' | 'warn' | 'soon' | 'ok' } {
  const days = daysUntil(dateIso, now)
  if (days < 0) return { label: 'Expired', tone: 'expired' }
  if (days <= warnDays) return { label: `${days}d left`, tone: 'warn' }
  if (days <= Math.max(90, warnDays)) return { label: `${days}d left`, tone: 'soon' }
  return { label: `${days}d left`, tone: 'ok' }
}
