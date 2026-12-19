import { describe, expect, it } from 'vitest'
import { cellText, columnsFor, ssrParams, ssrPresets, ssrQuery, type SsrRow } from './ssr-api'

const row = (o: Partial<SsrRow> = {}): SsrRow => ({ key: 'k', label: 'L', kind: 'product', opening: 1, purchased: 2, totalStock: 3, grossSale: 4, bonus: 0, bonusClaimed: null, discountClaimed: null, netSale: 1234.5, netSaleValue: 9999.6, closingQty: 5, closingValue: 10, closingValueCp: 8, ...o })

describe('SSR (same rules as the web app)', () => {
  it('has the web presets in Pakistan time', () => {
    const p = ssrPresets(Date.parse('2026-01-09T20:30:00Z')) // already 10 Jan in Karachi
    expect(p.map((x) => x.key)).toEqual(['today', 'yesterday', '7d', '30d', 'month', 'lastMonth', 'year'])
    expect(p[0]).toMatchObject({ from: '2026-01-10', to: '2026-01-10' })
    expect(p[1].from).toBe('2026-01-09')
    expect(p[5]).toMatchObject({ from: '2025-12-01', to: '2025-12-31' })
    expect(p[6].from).toBe('2026-01-01')
  })
  it('hides cost and comparison columns unless they apply', () => {
    const keys = (canViewCost: boolean, prev?: number) => columnsFor({ canViewCost, totals: row({ prevNetSales: prev }) }).map((c) => c.key)
    expect(keys(false)).not.toContain('closingValueCp')
    expect(keys(true)).toContain('closingValueCp')
    expect(keys(false)).not.toContain('changePct')
    expect(keys(false, 100)).toContain('changePct')
  })
  it('formats cells', () => {
    expect(cellText('netSaleValue', row())).toBe('10000')
    expect(cellText('netSale', row())).toBe('1,234.5')
    expect(cellText('bonusClaimed', row({ bonusClaimed: 'vendor' }))).toBe('Vendor')
    expect(cellText('discountClaimed', row({ discountClaimed: 'no' }))).toBe('No')
    expect(cellText('changePct', row({ changePct: -5 }))).toBe('▼ 5%')
    expect(cellText('rate', row())).toBe('')
    expect(cellText('rate', row({ rate: 200, cpRate: 170 }))).toBe('200.00 · CP 170.00')
  })
  it('builds the query and pages only the product view', () => {
    const base = { from: 'a', to: 'b', salesmanIds: ['u1', 'u2'], sort: 's:desc', search: ' x ', page: 3 }
    expect(ssrParams({ ...base, view: 'manufacturer' })).toEqual({ from: 'a', to: 'b', branchId: undefined, salesmanIds: 'u1,u2', view: 'manufacturer', sort: 's:desc', search: 'x', page: undefined })
    expect(ssrParams({ ...base, view: 'product', branchId: 'br' }).page).toBe('3')
    expect(ssrQuery({ a: '1', b: undefined, c: '' })).toBe('a=1')
  })
})
