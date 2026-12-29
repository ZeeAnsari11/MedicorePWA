import { describe, expect, it } from 'vitest'
import { branchCpPercent, buildPriceRows, cpPercentFor, editProblem, EMPTY_DRAFT, isBatchMove, linesFromPurchase, lineTotal, mergeIdenticalLines, priceHint, validateEntry, type PurchaseLine } from './lines'

const line = (over: Partial<PurchaseLine> = {}): PurchaseLine => ({
  key: 'a', productId: 'p1', productName: 'Panadol', batchNumber: 'B1', expiryDate: '2030-01-31', quantity: 10, purchasePrice: 100, sellingPrice: 100, ...over,
})

describe('purchase lines (same rules as the web app)', () => {
  it('rounds subtotal, discount and tax to 2 decimals step by step', () => {
    expect(lineTotal({ quantity: 3, purchasePrice: 33.3, discountPercent: 10, taxPercent: 5 })).toBe(94.41) // subtotal 99.9, discount 9.99, tax 4.5 (4.4955)
    expect(lineTotal({ quantity: 10, purchasePrice: 100 })).toBe(1000)
  })

  it('merges identical lines and adds quantity and bonus', () => {
    const merged = mergeIdenticalLines([line({ key: 'a', bonusQuantity: 1 }), line({ key: 'b', batchNumber: ' b1 ', bonusQuantity: 2 }), line({ key: 'c', purchasePrice: 90 })])
    expect(merged).toHaveLength(2)
    expect(merged[0]).toMatchObject({ quantity: 20, bonusQuantity: 3 })
  })

  it('validates the entry row with the web messages', () => {
    expect(validateEntry(EMPTY_DRAFT, '2026-12-09')).toMatchObject({ productId: 'Select a product', batchNumber: 'Batch # is required', expiryDate: 'Expiry is required', quantity: 'Qty must be greater than 0', purchasePrice: 'Rate must be greater than 0' })
    expect(validateEntry({ ...EMPTY_DRAFT, purchasePrice: '0' }, '2026-12-09').purchasePrice).toBe('Rate must be greater than 0')
    expect(validateEntry({ ...EMPTY_DRAFT, purchasePrice: '12.5' }, '2026-12-09').purchasePrice).toBeUndefined()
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
    expect(priceHint('TP', 100, 15)).toBe('CP 85.00 · DP 90.10')
    expect(priceHint('TP', 100, 0)).toBeNull()
  })

  it('lists products whose TP or CP the purchase would change', () => {
    const products = [{ id: 'p1', name: 'Panadol', tp: 100, cp: 85 }, { id: 'p2', name: 'Brufen', tp: 100, cp: 85 }]
    // TP rate 100 at 15%: CP 85, TP 100: p1 is unchanged. p2 at TP 120: CP 102, TP 120.
    const rows = buildPriceRows([line({ purchasePrice: 100 }), line({ key: 'y', productId: 'p2', purchasePrice: 120 })], products, 'TP', 15)
    expect(rows).toEqual([{ productId: 'p2', name: 'Brufen', oldCp: 85, newCp: 102, oldTp: 100, newTp: 120 }])
    // CP rate 130 at 15%: TP 149.5
    expect(buildPriceRows([line({ productId: 'p1', purchasePrice: 130 })], products, 'CP', 15)).toEqual([{ productId: 'p1', name: 'Panadol', oldCp: 85, newCp: 130, oldTp: 100, newTp: 149.5 }])
  })

  it('edit: quantity cannot drop below what is sold, and a fully sold batch cannot move', () => {
    const sold = line({ sourceBatchId: 'b1', sourceBatchNumber: 'B1', sourceQuantity: 10, soldQuantity: 6, quantity: 5 })
    expect(editProblem([sold])).toBe('Panadol: 6 units of batch "B1" are already sold, so the quantity cannot go below that.')
    const moved = line({ sourceBatchId: 'b1', sourceBatchNumber: 'B1', sourceQuantity: 10, soldQuantity: 10, batchNumber: 'B2' })
    expect(isBatchMove(moved)).toBe(true)
    expect(editProblem([moved])).toBe('Panadol: all units of batch "B1" are already sold, so its batch cannot be changed.')
    expect(editProblem([line({ sourceBatchId: 'b1', sourceBatchNumber: 'B1', sourceQuantity: 10, soldQuantity: 4, batchNumber: 'B2' })])).toBeNull()
  })

  it('edit: lines from a purchase remember their batch, paid plus bonus units, and sold units', () => {
    const [l] = linesFromPurchase([{ productId: 'p1', productName: 'Panadol', batchNumber: 'B1', expiryDate: '2030-01-31T00:00:00.000Z', quantity: 10, bonusQuantity: 2, purchasePrice: 100, sellingPrice: 100, batchId: 'b1', soldQuantity: 3 }])
    expect(l).toMatchObject({ expiryDate: '2030-01-31', sourceBatchId: 'b1', sourceQuantity: 12, soldQuantity: 3 })
  })
})
