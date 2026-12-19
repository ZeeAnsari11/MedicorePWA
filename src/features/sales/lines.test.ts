import { describe, expect, it } from 'vitest'
import {
  allocateAcrossBatches, eligibleBatches, EMPTY_DRAFT, lineTotal, mergeIdenticalSaleLines, saleCost, saleRate, splitPaidAndBonus, usedByBatch, validateEntry, withRemainingStock,
  type Batch, type SaleLine,
} from './lines'

const day = 86_400_000
const b = (id: string, qty: number, offsetDays: number): Batch => ({ id, productId: 'p', batchNumber: id.toUpperCase(), quantity: qty, expiryDate: new Date(Date.now() + offsetDays * day).toISOString() })

describe('sale line math (same as the web app)', () => {
  it('line total = qty × price, less discount %, plus tax % on the discounted amount; bonus is not charged', () => {
    expect(lineTotal({ quantity: 10, unitPrice: 20 })).toBe(200)
    expect(lineTotal({ quantity: 10, unitPrice: 20, discountPercent: 10 })).toBe(180)
    expect(lineTotal({ quantity: 10, unitPrice: 20, discountPercent: 10, taxPercent: 5 })).toBeCloseTo(189, 10)
    expect(lineTotal({ quantity: 0, unitPrice: 20 })).toBe(0)
  })
  it('offers only in-stock, unexpired batches, nearest expiry first', () => {
    const list = eligibleBatches([b('late', 5, 90), b('gone', 0, 10), b('expired', 5, -1), b('soon', 5, 10)])
    expect(list.map((x) => x.id)).toEqual(['soon', 'late'])
  })
  it('a batch expiring today is still sellable', () => {
    const now = new Date()
    now.setHours(12, 0, 0, 0)
    const today = new Date(now)
    today.setHours(0, 0, 0, 0)
    expect(eligibleBatches([{ ...b('t', 5, 0), expiryDate: today.toISOString() }], now)).toHaveLength(1)
  })
  const line = (batchId: string, quantity: number, bonus: number, groupId = 'g'): SaleLine => ({ key: `${groupId}${batchId}`, groupId, productId: 'p', productName: 'P', batchId, batchNumber: batchId, quantity, bonus, unitPrice: 1 })
  it('held-back stock counts paid + bonus per batch and can ignore the group being edited', () => {
    const lines = [line('a', 3, 1, 'g1'), line('a', 2, 0, 'g2'), line('b', 1, 0, 'g2')]
    expect([...usedByBatch(lines)]).toEqual([['a', 6], ['b', 1]])
    expect([...usedByBatch(lines, 'g2')]).toEqual([['a', 4]])
    expect(withRemainingStock([b('a', 6, 5), b('b', 1, 5), b('c', 4, 5)], usedByBatch(lines)).map((x) => [x.id, x.quantity])).toEqual([['c', 4]])
  })
  it('allocates from the chosen batch, then later-expiry ones, then earlier ones, and reports what is unmet', () => {
    const avail = [b('a', 3, 5), b('b', 4, 10), b('c', 5, 20)]
    expect(allocateAcrossBatches(avail, 'b', 6).allocations.map((x) => [x.batch.id, x.quantity])).toEqual([['b', 4], ['c', 2]])
    expect(allocateAcrossBatches(avail, 'c', 9).allocations.map((x) => [x.batch.id, x.quantity])).toEqual([['c', 5], ['a', 3], ['b', 1]])
    expect(allocateAcrossBatches(avail, 'a', 20)).toMatchObject({ unmet: 8 })
    expect(allocateAcrossBatches(avail, 'unknown', 2).allocations[0].batch.id).toBe('a') // unknown start = nearest expiry
  })
  it('splits "paid + bonus" so the first units are sold and the rest are free, one entry per batch', () => {
    const { allocations } = allocateAcrossBatches([b('a', 3, 5), b('b', 4, 10)], 'a', 6)
    expect(splitPaidAndBonus(allocations, 4).map((x) => [x.batch.id, x.quantity, x.bonus])).toEqual([['a', 3, 0], ['b', 1, 2]])
    expect(splitPaidAndBonus(allocations, 0).map((x) => [x.quantity, x.bonus])).toEqual([[0, 3], [0, 3]])
  })
})

describe('entry validation (web messages)', () => {
  const avail = [b('a', 5, 10)]
  const ctx = (over = {}) => ({ unitPrice: '10', cp: 5, hasProduct: true, available: avail, stockKnown: true, isAdmin: true, canViewPrices: true, ...over })
  const d = (over = {}) => ({ ...EMPTY_DRAFT, productId: 'p', quantity: '2', ...over })
  it('accepts a good line', () => expect(validateEntry(d(), ctx())).toEqual({}))
  it('needs a product and a quantity, but a bonus-only line is fine', () => {
    expect(validateEntry({ ...EMPTY_DRAFT }, ctx())).toMatchObject({ product: 'Select a product', quantity: 'Qty must be greater than 0' })
    expect(validateEntry(d({ quantity: '0' }), ctx()).quantity).toBe('Qty must be greater than 0')
    expect(validateEntry(d({ quantity: '0', bonusQuantity: '2' }), ctx())).toEqual({})
  })
  it('refuses more than is in stock (qty + bonus) and says so', () => {
    expect(validateEntry(d({ quantity: '6' }), ctx()).quantity).toBe('Only 5 in stock')
    expect(validateEntry(d({ quantity: '4', bonusQuantity: '2' }), ctx()).quantity).toBe('Only 5 in stock (qty + bonus)')
    expect(validateEntry(d(), ctx({ available: [] })).quantity).toBe('No stock available')
    expect(validateEntry(d({ quantity: '600' }), ctx({ stockKnown: false })).quantity).toBeUndefined() // stock not loaded yet
  })
  it('an admin never sells below cost after discount; exactly at cost is allowed', () => {
    expect(validateEntry(d(), ctx({ unitPrice: '4' })).unitPrice).toBe('Below cost (5.00)')
    expect(validateEntry(d({ discountPercent: '50' }), ctx({ unitPrice: '10' }))).toEqual({})
    expect(validateEntry(d({ discountPercent: '51' }), ctx({ unitPrice: '10' })).unitPrice).toBe('Below cost (5.00)')
    expect(validateEntry(d(), ctx({ unitPrice: '' })).unitPrice).toBe('Price must be 0 or more')
  })
  it('an order booker is told the dealer price (CP + 6%); an admin without price access sees no figure', () => {
    expect(validateEntry(d(), ctx({ cp: 391, unitPrice: '40', isAdmin: false })).unitPrice).toBe('Below dealer price (414.46)')
    expect(validateEntry(d(), ctx({ cp: 391, unitPrice: '414.46', isAdmin: false }))).toEqual({})
    expect(validateEntry(d(), ctx({ cp: 391, unitPrice: '40', canViewPrices: false })).unitPrice).toBe('Below minimum price')
    expect(validateEntry(d(), ctx({ cp: 391, unitPrice: '40' })).unitPrice).toBe('Below cost (391.00)')
  })
  it('discount and tax are 0–100', () => {
    expect(validateEntry(d({ discountPercent: '101' }), ctx()).discountPercent).toBe('Disc % must be 0-100')
    expect(validateEntry(d({ taxPercent: '-1' }), ctx()).taxPercent).toBe('Tax % must be 0-100')
  })
})

describe('identical lines merge (same as the web app)', () => {
  const l = (key: string, over: Partial<SaleLine> = {}): SaleLine => ({ key, groupId: key, productId: 'p', productName: 'Cetirizine', batchId: 'b1', batchNumber: 'B1', quantity: 1, bonus: 0, unitPrice: 40, ...over })
  it('the same product, batch, price, discount and tax become one line with the quantity added', () => {
    const out = mergeIdenticalSaleLines([l('a', { quantity: 1 }), l('b', { quantity: 2, bonus: 1 })])
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ key: 'a', quantity: 3, bonus: 1 })
  })
  it('a different batch, price, discount or tax stays a separate line', () => {
    expect(mergeIdenticalSaleLines([l('a'), l('b', { batchId: 'b2' })])).toHaveLength(2)
    expect(mergeIdenticalSaleLines([l('a'), l('b', { unitPrice: 41 })])).toHaveLength(2)
    expect(mergeIdenticalSaleLines([l('a'), l('b', { discountPercent: 5 })])).toHaveLength(2)
    expect(mergeIdenticalSaleLines([l('a'), l('b', { taxPercent: 5 })])).toHaveLength(2)
  })
  it('an unset and a zero discount or tax are the same', () => {
    expect(mergeIdenticalSaleLines([l('a'), l('b', { discountPercent: 0, taxPercent: 0 })])).toHaveLength(1)
  })
  it('a delivery challan line never merges', () => {
    expect(mergeIdenticalSaleLines([l('a', { fromChallan: true }), l('b')])).toHaveLength(2)
  })
  it('does not change the lines it was given', () => {
    const a = l('a'); mergeIdenticalSaleLines([a, l('b')]); expect(a.quantity).toBe(1)
  })
})

describe('sale rate', () => {
  const mk = (id: string, quantity: number, sellingPrice?: number, purchasePrice?: number): Batch => ({ id, productId: 'p', batchNumber: id, expiryDate: '2027-01-01', quantity, sellingPrice, purchasePrice })
  const batches = [mk('a', 9, 50, 42.5), mk('b', 9, 90, 76.5), mk('c', 11, 100, 85)]

  it('Highest TP Sale sells at the highest TP among batches in stock', () => {
    expect(saleRate('HIGHEST_TP', batches[0], batches, 70)).toBe(100)
    expect(saleRate('HIGHEST_TP', batches[0], [...batches, mk('d', 0, 150)], 70)).toBe(100)
    expect(saleRate('HIGHEST_TP', undefined, [], 70)).toBe(70)
  })

  it('Batch Wise sells each batch at its own TP and falls back to the product TP when a batch has none', () => {
    expect(saleRate('BATCH_WISE', batches[0], batches, 100)).toBe(50)
    expect(saleRate('BATCH_WISE', batches[1], batches, 100)).toBe(90)
    expect(saleRate('BATCH_WISE', mk('e', 3), batches, 100)).toBe(100)
  })

  it('the minimum price works from the batch CP only when Batch Wise', () => {
    expect(saleCost('BATCH_WISE', batches[0], 85)).toBe(42.5)
    expect(saleCost('HIGHEST_TP', batches[0], 85)).toBe(85)
  })
})

describe('DP / CP floor by sale rate', () => {
  const mk = (id: string, sellingPrice: number, purchasePrice: number): Batch => ({ id, productId: 'p', batchNumber: id, expiryDate: '2027-01-01', quantity: 9, sellingPrice, purchasePrice })
  const low = mk('low', 50, 42.5)
  const top = mk('top', 100, 85)
  const ctx = (cp: number, over = {}) => ({ unitPrice: '45', cp, hasProduct: true, available: [low, top], stockKnown: true, isAdmin: false, canViewPrices: true, ...over })
  const d = { ...EMPTY_DRAFT, productId: 'p', quantity: '1' }

  it('Batch Wise: an order booker is held to the drawn batch DP (45.05 for CP 42.50, 90.10 for CP 85)', () => {
    expect(validateEntry(d, ctx(saleCost('BATCH_WISE', low, 85))).unitPrice).toBe('Below dealer price (45.05)')
    expect(validateEntry(d, ctx(saleCost('BATCH_WISE', low, 85), { unitPrice: '45.05' }))).toEqual({})
    expect(validateEntry(d, ctx(saleCost('BATCH_WISE', top, 85), { unitPrice: '90' })).unitPrice).toBe('Below dealer price (90.10)')
  })
  it('Batch Wise: an admin is held to the batch CP', () => {
    expect(validateEntry(d, ctx(saleCost('BATCH_WISE', low, 85), { isAdmin: true, unitPrice: '42.49' })).unitPrice).toBe('Below cost (42.50)')
    expect(validateEntry(d, ctx(saleCost('BATCH_WISE', low, 85), { isAdmin: true, unitPrice: '42.5' }))).toEqual({})
  })
  it('Highest TP: every batch is held to the product CP (85 → DP 90.10)', () => {
    expect(validateEntry(d, ctx(saleCost('HIGHEST_TP', low, 85))).unitPrice).toBe('Below dealer price (90.10)')
    expect(validateEntry(d, ctx(saleCost('HIGHEST_TP', low, 85), { isAdmin: true, unitPrice: '85' }))).toEqual({})
  })
})
