import { describe, expect, it } from 'vitest'
import { claimCellLabel, claimToast, isPickable, PRESETS, reportQuery, selectedRows, type ClaimRow } from './claims-api'

const row = (o: Partial<ClaimRow> = {}): ClaimRow => ({ key: 's|p|b', saleId: 's', invoiceNumber: 'INV-1', saleDate: '2026-12-01', manufacturerName: 'M', productId: 'p', productName: 'P', batchId: 'b', batchNumber: 'B1', quantity: 5, vendors: [], claimed: false, ...o })

describe('bonus / discount claims (same rules as the web app)', () => {
  it('uses Pakistan-time day presets', () => {
    const now = Date.parse('2026-12-09T20:30:00Z') // already 10 Dec in Karachi
    const p = PRESETS(now)
    expect(p.find((x) => x.key === 'today')).toMatchObject({ from: '2026-12-10', to: '2026-12-10' })
    expect(p.find((x) => x.key === '7d')?.from).toBe('2026-12-04')
    expect(p.find((x) => x.key === 'month')?.from).toBe('2026-12-01')
    expect(p.find((x) => x.key === 'year')?.from).toBe('2026-01-01')
  })

  it('only unclaimed rows with something to claim can be picked', () => {
    expect(isPickable('bonus', row())).toBe(true)
    expect(isPickable('bonus', row({ claimed: true }))).toBe(false)
    expect(isPickable('bonus', row({ quantity: 0, covered: 3 }))).toBe(false)
    expect(isPickable('discount', row({ quantity: 0 }))).toBe(true)
    expect(claimCellLabel('bonus', row({ quantity: 0, covered: 3 }))).toBe('Covered by vendor')
    expect(claimCellLabel('discount', row())).toBe('—')
  })

  it('drops ticked rows that left the report', () => {
    const rows = [row({ key: 'a' }), row({ key: 'b', claimed: true })]
    expect(selectedRows('bonus', rows, new Set(['a', 'b', 'gone'])).map((r) => r.key)).toEqual(['a'])
  })

  it('builds the report query, leaving out empty filters', () => {
    expect(reportQuery({ from: 'a', to: 'b', status: 'unclaimed' })).toEqual({ from: 'a', to: 'b', status: 'unclaimed' })
    expect(reportQuery({ from: 'a', to: 'b', status: 'all', branchId: 'br', manufacturerId: 'm', productId: 'p' })).toEqual({ from: 'a', to: 'b', status: 'all', branchId: 'br', manufacturerId: 'm', productId: 'p' })
  })

  it('describes created claims', () => {
    expect(claimToast('bonus', { claims: [{ claimNumber: 4, manufacturerName: 'GSK', quantity: 12 }] })).toBe('Claim #4 (GSK, 12 units)')
    expect(claimToast('discount', { claims: [{ claimNumber: 3, manufacturerName: 'GSK', quantity: 1, amount: 99.6 }] })).toBe('Claim #3 (GSK, 99.6)')
  })
})
