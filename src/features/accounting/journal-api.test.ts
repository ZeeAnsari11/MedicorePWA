import { describe, expect, it } from 'vitest'
import { isCashIn, receiptBody, visibleReceipts, type JournalEntry } from './journal-api'

const e = (o: Partial<JournalEntry> = {}): JournalEntry => ({ id: 'e', entryNumber: 'JE-1', entryDate: '2026-12-05T10:00:00', sourceType: 'MANUAL', description: 'Sold cartons', lines: [{ accountId: 'cash', debit: 50, credit: 0 }, { accountId: 'inc', debit: 0, credit: 50 }], totalDebit: 50, totalCredit: 50, status: 'POSTED', ...o })
const out = e({ id: 'o', description: 'Disposal fee', lines: [{ accountId: 'cash', debit: 0, credit: 20 }, { accountId: 'exp', debit: 20, credit: 0 }] })

describe('general receipts (same rules as the web app)', () => {
  it('cash in is a debit on the Cash account', () => {
    expect(isCashIn(e(), 'cash')).toBe(true)
    expect(isCashIn(out, 'cash')).toBe(false)
  })

  it('shows only manual receipts, narrowed by date, type and search', () => {
    const all = [e(), out, e({ id: 's', sourceType: 'SALE' }), e({ id: 'old', entryDate: '2026-11-01T10:00:00' })]
    const base = { from: '', to: '', kind: 'ALL' as const, cashId: 'cash' }
    expect(visibleReceipts(all, base).map((x) => x.id)).toEqual(['e', 'o', 'old'])
    expect(visibleReceipts(all, { ...base, kind: 'CREDIT' }).map((x) => x.id)).toEqual(['e', 'old'])
    expect(visibleReceipts(all, { ...base, kind: 'DEBIT' }).map((x) => x.id)).toEqual(['o'])
    expect(visibleReceipts(all, { ...base, from: '2026-12-01' }).map((x) => x.id)).toEqual(['e', 'o'])
    expect(visibleReceipts(all, { ...base, search: 'disposal' }).map((x) => x.id)).toEqual(['o'])
  })

  it('posts cash against other income (credit) or other expenses (debit)', () => {
    const base = { value: 50, cashId: 'cash', otherId: 'oth', branchId: 'b1', entryDate: '2026-12-09', description: ' Cartons ' }
    expect(receiptBody({ ...base, credit: true }).lines).toEqual([{ accountId: 'cash', debit: 50, credit: 0 }, { accountId: 'oth', debit: 0, credit: 50 }])
    expect(receiptBody({ ...base, credit: false }).lines).toEqual([{ accountId: 'cash', debit: 0, credit: 50 }, { accountId: 'oth', debit: 50, credit: 0 }])
    expect(receiptBody({ ...base, credit: true }).description).toBe('Cartons')
  })
})
