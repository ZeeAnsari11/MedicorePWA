import { describe, expect, it } from 'vitest'
import { clampQty, inRange, returnBody, returnRows, returnTotals, settlementLabel, type ReturnRecord } from './returns-api'

const sale = [{ productId: 'p1', productName: 'Panadol', batchAllocations: [{ batchId: 'b1', batchNumber: 'B1', originalQuantity: 10, alreadyReturned: 2, returnable: 8 }, { batchId: 'b2', batchNumber: 'B2', originalQuantity: 5, alreadyReturned: 0, returnable: 5 }] }]
const purchase = [{ productId: 'p1', productName: 'Panadol', batchId: 'b1', batchNumber: 'B1', originalQuantity: 10, alreadyReturned: 0, returnable: 10 }]

describe('returns (same rules as the web app)', () => {
  it('lists one row per batch for sales and purchases', () => {
    expect(returnRows('sale', sale, []).map((r) => [r.key, r.returnable])).toEqual([['p1:b1', 8], ['p1:b2', 5]])
    expect(returnRows('purchase', [], purchase).map((r) => r.key)).toEqual(['p1:b1'])
  })

  it('clamps the quantity to what is returnable', () => {
    expect(clampQty(12, 8)).toBe(8)
    expect(clampQty(-3, 8)).toBe(0)
    expect(clampQty(NaN, 8)).toBe(0)
  })

  it('groups sale batches under their product and drops empty rows', () => {
    const rows = returnRows('sale', sale, [])
    expect(returnBody('sale', 's1', rows, { 'p1:b1': 3, 'p1:b2': 1 }, ' damaged ', '2026-12-09')).toEqual({ saleId: 's1', items: [{ productId: 'p1', batchAllocations: [{ batchId: 'b1', quantity: 3 }, { batchId: 'b2', quantity: 1 }] }], reason: 'damaged', returnDate: '2026-12-09' })
    expect((returnBody('sale', 's1', rows, { 'p1:b2': 1 }, '', 'd').items[0] as { batchAllocations: unknown[] }).batchAllocations).toEqual([{ batchId: 'b2', quantity: 1 }])
  })

  it('sends a purchase return line per batch', () => {
    expect(returnBody('purchase', 'pu1', returnRows('purchase', [], purchase), { 'p1:b1': 4 }, '', 'd')).toEqual({ purchaseId: 'pu1', items: [{ productId: 'p1', batchId: 'b1', quantity: 4 }], reason: undefined, returnDate: 'd' })
  })

  it('describes the settlement and totals', () => {
    expect(settlementLabel({})).toBe('—')
    expect(settlementLabel({ settlement: { appliedToOutstanding: 40, refundAmount: 10, creditAmount: 0, method: 'CASH' } })).toBe('40 off invoice, 10 refunded (CASH)')
    expect(settlementLabel({ settlement: { mode: 'REFUND', appliedToOutstanding: 0, refundAmount: 0, creditAmount: 0 } })).toBe('Refund')
    const r = (o: Partial<ReturnRecord>): ReturnRecord => ({ id: 'x', returnDate: '2026-12-01', items: [], ...o })
    expect(returnTotals([r({ total: 100 }), r({ total: 50, kind: 'CANCELLATION' }), r({ total: 20, kind: 'RETURN' })])).toEqual({ count: 2, returned: 120, cancelled: 50 })
    expect(inRange('2026-12-05T10:00:00', '2026-12-01', '2026-12-05')).toBe(true)
    expect(inRange('2026-12-05T10:00:00', '2026-12-06', '')).toBe(false)
  })
})
