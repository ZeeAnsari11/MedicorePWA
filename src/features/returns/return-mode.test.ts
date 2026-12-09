import { describe, expect, it } from 'vitest'
import { returnRequestBody, returnRows, returnSummary, type ReturnDoc } from './return-mode'

const sale: ReturnDoc = {
  id: 's1', branchId: 'b1', grandTotal: 1000, amountPaid: 1000,
  items: [{ productId: 'p1', productName: 'Panadol', quantity: 10, lineTotal: 1000, unitPrice: 100, batchAllocations: [{ batchId: 'x', batchNumber: 'A', quantity: 10 }], bonusAllocations: [{ batchId: 'x', quantity: 2 }] }],
}

describe('return rows', () => {
  it('carries paid and free units per batch and subtracts what already came back', () => {
    const [r] = returnRows('sale', sale, [{ items: [{ batchAllocations: [{ batchId: 'x', quantity: 4 }], bonusAllocations: [{ batchId: 'x', quantity: 1 }] }] }])
    expect(r).toMatchObject({ original: 10, returned: 4, returnable: 6, bonusOriginal: 2, bonusReturned: 1, bonusReturnable: 1, unitAmount: 100 })
  })
  it('a purchase batch cannot return more than is still in stock', () => {
    const doc: ReturnDoc = { id: 'p1', grandTotal: 500, amountPaid: 0, items: [{ productId: 'p', quantity: 10, lineTotal: 500, batchId: 'b', batchNumber: 'B1', inStockQuantity: 3 }] }
    expect(returnRows('purchase', doc, [])[0]).toMatchObject({ returnable: 3, unitAmount: 50 })
  })
})

describe('return summary', () => {
  it('adjusts against the outstanding balance first, then refunds or keeps the excess as credit', () => {
    const doc = { grandTotal: 1000, amountPaid: 800 }
    expect(returnSummary(doc, 300, 'ADJUST')).toMatchObject({ applied: 200, excess: 100, refund: 0, credit: 100, newOutstanding: 0, newNet: 700, newPaid: 800 })
    expect(returnSummary(doc, 300, 'REFUND')).toMatchObject({ refund: 100, credit: 0, newPaid: 700 })
  })
})

describe('return request', () => {
  it('sends the reason label, settlement and per-batch conditions, free units only when some come back', () => {
    const rows = returnRows('sale', sale, [])
    const base = { reasonCode: 'DAMAGED' as const, notes: ' x ', mode: 'ADJUST' as const, method: 'CASH' as const, refund: 0, condition: { x: 'EXPIRED' as const } }
    const body = returnRequestBody('sale', sale, { rows, qty: () => 3, bonus: () => 0 }, base)
    expect(body).toMatchObject({ branchId: 'b1', reasonCode: 'DAMAGED', reason: 'Damaged', notes: 'x', settlement: { mode: 'ADJUST' } })
    expect(body.items[0]).toEqual({ productId: 'p1', batchAllocations: [{ batchId: 'x', quantity: 3, condition: 'EXPIRED' }], bonusAllocations: undefined })
    const refund = returnRequestBody('sale', sale, { rows, qty: () => 3, bonus: () => 2 }, { ...base, mode: 'REFUND', refund: 50 })
    expect(refund.settlement).toEqual({ mode: 'REFUND', method: 'CASH' })
    expect((refund.items[0] as { bonusAllocations?: unknown[] }).bonusAllocations).toHaveLength(1)
  })
})
