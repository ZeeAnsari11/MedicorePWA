import { describe, expect, it } from 'vitest'
import { defaultRange, descriptionParts, documentHref, invoiceHref, PRESETS, type LedgerRow } from './ledger-api'

const row = (over: Partial<LedgerRow> = {}): LedgerRow => ({ entryId: 'e', entryNumber: 'JE-1', date: '2026-12-01', sourceType: 'PAYMENT', documentType: 'Payment', description: 'Against invoice 0004 and 0005 Difference 5.00', debit: 0, credit: 10, runningBalance: 0, ...over })

describe('ledger helpers (same as the web app)', () => {
  it('defaults to this month; presets cover last month and the year', () => {
    const now = new Date(2026, 11, 9)
    expect(defaultRange(now)).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(PRESETS.find((p) => p.key === 'lastMonth')!.range(now)).toEqual({ from: '2026-11-01', to: '2026-11-30' })
    expect(PRESETS.find((p) => p.key === 'year')!.range(now)).toEqual({ from: '2026-01-01', to: '2026-12-31' })
  })

  it('opens each document where the web does', () => {
    expect(documentHref({ type: 'SALE', id: 's1', number: '1' })).toBe('/sales?open=s1')
    expect(documentHref({ type: 'PAYMENT', id: 'p1', number: '1', partyType: 'CUSTOMER' })).toBe('/accounting/receipts?open=p1')
    expect(documentHref({ type: 'PAYMENT', id: 'p1', number: '1', partyType: 'VENDOR' })).toBe('/accounting/payments?open=p1')
    expect(documentHref({ type: 'PURCHASE_RETURN', id: 'r1', number: 'R' })).toBe('/accounting/returns?mode=purchase&open=r1')
    expect(documentHref({ type: 'BONUS_CLAIM', id: 'b', number: 'Bonus Claim #4' })).toBe('/reports/claim-bonus/claims/4')
    expect(documentHref({ type: 'EXPENSE', id: 'x', number: 'E' })).toBe('/accounting/expenses')
  })

  it('a customer payment opens its invoice view-only with the payment marked', () => {
    const r = row({ reference: { type: 'PAYMENT', id: 'p9', number: '9', partyType: 'CUSTOMER' } })
    expect(invoiceHref(r, { type: 'SALE', id: 's1', number: '0004', amount: 5 })).toBe('/sales?open=s1&readonly=1&payment=p9')
    expect(invoiceHref(row({ reference: { type: 'PAYMENT', id: 'p9', number: '9', partyType: 'VENDOR' } }), { type: 'PURCHASE', id: 'u1', number: 'P-1', amount: 5 })).toBe('/purchases?open=u1')
  })

  it('links each invoice number in the description and bolds the difference', () => {
    const parts = descriptionParts(row({ invoices: [{ type: 'SALE', id: 's1', number: '0004', amount: 5 }, { type: 'SALE', id: 's2', number: '0005', amount: 5 }] }))
    expect(parts.filter((p) => p.invoice).map((p) => p.text)).toEqual(['0004', '0005'])
    expect(parts.find((p) => p.bold)?.text).toBe('Difference 5.00')
    expect(descriptionParts(row({ description: 'Plain' }))).toEqual([{ text: 'Plain' }])
  })
})
