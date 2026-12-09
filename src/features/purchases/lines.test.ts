import { describe, expect, it } from 'vitest'
import { branchCpPercent, buildPriceRows, cpPercentFor, EMPTY_DRAFT, lineTotal, mergeIdenticalLines, priceHint, validateEntry, type PurchaseLine } from './lines'

const line = (over: Partial<PurchaseLine> = {}): PurchaseLine => ({
  key: 'a', productId: 'p1', productName: 'Panadol', batchNumber: 'B1', expiryDate: '2030-01-31', quantity: 10, purchasePrice: 100, sellingPrice: 100, ...over,
})

describe('purchase lines (same rules as the web app)', () => {
  it('rounds subtotal, discount and tax step by step', () => {
    expect(lineTotal({ quantity: 3, purchasePrice: 33.3, discountPercent: 10, taxPercent: 5 })).toBe(95) // subtotal 100, discount 10, tax round(4.5) = 5
    expect(lineTotal({ quantity: 10, purchasePrice: 100 })).toBe(1000)
  })

  it('merges identical lines and adds quantity and bonus', () => {
    const merged = mergeIdenticalLines([line({ key: 'a', bonusQuantity: 1 }), line({ key: 'b', batchNumber: ' b1 ', bonusQuantity: 2 }), line({ key: 'c', purchasePrice: 90 })])
    expect(merged).toHaveLength(2)
    expect(merged[0]).toMatchObject({ quantity: 20, bonusQuantity: 3 })
  })

  it('validates the entry row with the web messages', () => {
    expect(validateEntry(EMPTY_DRAFT, '2026-12-09')).toMatchObject({ productId: 'Select a product', batchNumber: 'Batch # is required', expiryDate: 'Expiry is required', quantity: 'Qty must be greater than 0', purchasePrice: 'Rate must be 0 or more' })
    const ok = { ...EMPTY_DRAFT, productId: 'p', batchNumber: 'x', expiryDate: '2026-12-08', quantity: '1', purchasePrice: '5' }
    expect(validateEntry(ok, '2026-12-09').expiryDate).toBe('Expiry cannot be in the past')
    expect(validateEntry({ ...ok, expiryDate: '2026-12-09', discountPercent: '101' }, '2026-12-09').discountPercent).toBe('Disc % must be 0-100')
  })

  it('works out the other price from the right percentage', () => {
    expect(cpPercentFor('TP', '10', 15)).toBe(10)
    expect(cpPercentFor('TP', '', 15)).toBe(15)
    expect(cpPercentFor('CP', '10', 15)).toBe(15)
    expect(branchCpPercent(undefined)).toBe(15)
    expect(branchCpPercent({ cpPercentEnabled: false, cpPercent: 12 })).toBe(0)
    expect(priceHint('TP', 100, 15)).toBe('CP 85 · DP 90')
    expect(priceHint('TP', 100, 0)).toBeNull()
  })

  it('lists only price decreases against the vendor link, by the highest rate entered', () => {
    const rows = buildPriceRows([line({ purchasePrice: 80 }), line({ key: 'z', purchasePrice: 95 }), line({ key: 'y', productId: 'p2', purchasePrice: 120 })], [{ productId: 'p1', purchasePrice: 100 }, { productId: 'p2', purchasePrice: 100 }], new Map([['p1', 'Panadol'], ['p2', 'Brufen']]))
    expect(rows).toEqual([{ productId: 'p1', name: 'Panadol', oldPrice: 100, newPrice: 95 }])
  })
})
