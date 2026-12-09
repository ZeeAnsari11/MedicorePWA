import { describe, expect, it } from 'vitest'
import { advanceLabel, descriptionOf, inDateRange, paymentAccountId, totalsOf, type Payment } from './payments-api'

const pay = (o: Partial<Payment> = {}): Payment => ({ id: 'p', partyType: 'CUSTOMER', partyId: 'c', amount: 100, method: 'CASH', accountId: 'a', paymentDate: '2026-12-01', allocations: [], unallocatedAmount: 0, deletedAt: null, ...o })

describe('payments (same rules as the web app)', () => {
  it('cash goes to the Cash account, card and bank transfer to the Bank account', () => {
    const accounts = [{ id: 'ar', code: '1', name: 'AR', type: 'ASSET', systemKey: 'ACCOUNTS_RECEIVABLE', isActive: true }, { id: 'cash', code: '2', name: 'Cash', type: 'ASSET', systemKey: 'CASH', isActive: true }, { id: 'bank', code: '3', name: 'Bank', type: 'ASSET', systemKey: 'BANK', isActive: true }]
    expect(paymentAccountId(accounts, 'CASH')).toBe('cash')
    expect(paymentAccountId(accounts, 'CARD')).toBe('bank')
    expect(paymentAccountId(accounts, 'BANK_TRANSFER')).toBe('bank')
    expect(paymentAccountId([], 'CASH')).toBe('')
  })

  it('totals leave voided entries out', () => {
    expect(totalsOf([pay({ amount: 100, unallocatedAmount: 20, differenceAmount: 5 }), pay({ amount: 50 }), pay({ amount: 999, deletedAt: '2026-12-02' })])).toEqual({ count: 2, amount: 150, unapplied: 20, difference: 5 })
  })

  it('describes advances even without a note', () => {
    expect(descriptionOf(pay({ notes: 'Cheque' }))).toBe('Cheque')
    expect(descriptionOf(pay({ unallocatedAmount: 30 }))).toBe('Advance received')
    expect(descriptionOf(pay({ partyType: 'VENDOR', unallocatedAmount: 30 }))).toBe('Advance payment')
    expect(descriptionOf(pay({ unallocatedAmount: 30, allocations: [{ invoiceType: 'SALE', invoiceId: 's', amount: 70 }] }))).toBe('Includes advance of 30')
    expect(descriptionOf(pay())).toBe('')
    expect(advanceLabel('CUSTOMER', 70, 30)).toBe('Includes advance of 30')
  })

  it('filters by calendar day', () => {
    expect(inDateRange('2026-12-05T10:00:00Z', '2026-12-01', '2026-12-05')).toBe(true)
    expect(inDateRange('2026-12-06T00:00:00Z', '2026-12-01', '2026-12-05')).toBe(false)
    expect(inDateRange('2026-12-06', '', '')).toBe(true)
  })
})
