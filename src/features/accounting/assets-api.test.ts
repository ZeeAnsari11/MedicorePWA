import { describe, expect, it } from 'vitest'
import { assetTotals, disposalGainLoss, matchesAsset, type FixedAsset } from './assets-api'

const a = (o: Partial<FixedAsset> = {}): FixedAsset => ({ id: 'a', assetNumber: 1, name: 'Delivery van', cost: 1000, bookValue: 1000, purchaseDate: '2026-01-01', source: 'CASH', status: 'ACTIVE', ...o })

describe('fixed assets (same rules as the web app)', () => {
  it('counts and totals only assets still owned', () => {
    expect(assetTotals([a(), a({ cost: 500 }), a({ cost: 9999, status: 'DISPOSED' })])).toEqual({ count: 2, cost: 1500 })
  })
  it('gain or loss is the sale price less cost; zero is a write-off', () => {
    expect(disposalGainLoss(1000, 1200)).toBe(200)
    expect(disposalGainLoss(1000, 0)).toBe(-1000)
  })
  it('searches number, name and status', () => {
    expect(matchesAsset(a(), 'van')).toBe(true)
    expect(matchesAsset(a(), 'disposed')).toBe(false)
    expect(matchesAsset(a(), '')).toBe(true)
  })
})
