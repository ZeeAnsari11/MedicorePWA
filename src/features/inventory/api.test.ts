import { describe, expect, it } from 'vitest'
import { expiryState, matchesStockFilter, stockFilters, type InventoryRollup } from './api'

const NOW = new Date('2026-12-09T00:00:00Z').getTime()
const row = (over: Partial<InventoryRollup> = {}): InventoryRollup => ({ productId: 'p', productName: 'Panadol', unit: 'box', totalQuantity: 10, isLowStock: false, ...over })

describe('inventory rules (same as the web app)', () => {
  it('filters stock by status', () => {
    expect(matchesStockFilter(row(), 'in-stock', 30, NOW)).toBe(true)
    expect(matchesStockFilter(row({ totalQuantity: 0 }), 'out', 30, NOW)).toBe(true)
    expect(matchesStockFilter(row({ isLowStock: true }), 'low', 30, NOW)).toBe(true)
    expect(matchesStockFilter(row({ expiredQuantity: 3 }), 'expired', 30, NOW)).toBe(true)
    expect(matchesStockFilter(row(), 'expired', 30, NOW)).toBe(false)
  })

  it('"expiring" means nearest expiry within the branch window, not already past', () => {
    expect(matchesStockFilter(row({ nearestExpiryDate: '2026-12-20T00:00:00Z' }), 'expiring', 30, NOW)).toBe(true)
    expect(matchesStockFilter(row({ nearestExpiryDate: '2027-03-01T00:00:00Z' }), 'expiring', 30, NOW)).toBe(false)
    expect(matchesStockFilter(row({ nearestExpiryDate: '2026-12-01T00:00:00Z' }), 'expiring', 30, NOW)).toBe(false)
    expect(matchesStockFilter(row(), 'expiring', 30, NOW)).toBe(false)
  })

  it('leaves "Expiring in X days" out when the branch switched it off', () => {
    expect(stockFilters(30, true).map((f) => f.value)).toContain('expiring')
    expect(stockFilters(30, false).map((f) => f.value)).not.toContain('expiring')
    expect(stockFilters(45, true).at(-1)?.label).toBe('Expiring in 45 days')
  })

  it('labels expiry like the web badge', () => {
    expect(expiryState('2026-12-01T00:00:00Z', 30, NOW).tone).toBe('expired')
    expect(expiryState('2026-12-20T00:00:00Z', 30, NOW)).toEqual({ label: '11d left', tone: 'warn' })
    expect(expiryState('2027-02-01T00:00:00Z', 30, NOW).tone).toBe('soon')
    expect(expiryState('2027-12-01T00:00:00Z', 30, NOW).tone).toBe('ok')
  })
})
