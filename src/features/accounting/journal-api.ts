export type JournalEntryLine = { accountId: string; debit: number; credit: number }
export type JournalEntry = {
  id: string; branchId?: string; entryNumber: string; receiptNumber?: number; entryDate: string; sourceType: string; description: string
  lines: JournalEntryLine[]; totalDebit: number; totalCredit: number; status: 'POSTED' | 'REVERSED' | string; reversalOfEntryId?: string; reversedByEntryId?: string
}
export type ReceiptKind = 'ALL' | 'CREDIT' | 'DEBIT'

/** A receipt moves money through the Cash account: a debit on Cash is money in. */
export const isCashIn = (e: JournalEntry, cashId?: string) => !!e.lines.find((l) => l.accountId === cashId && l.debit > 0)
const day = (e: JournalEntry) => new Date(e.entryDate).toLocaleDateString('en-CA')

/** Only receipts entered on this screen (MANUAL); system entries live in their own pages and the ledgers. */
export function visibleReceipts(entries: JournalEntry[], o: { from: string; to: string; kind: ReceiptKind; cashId?: string; search?: string }): JournalEntry[] {
  const t = (o.search ?? '').trim().toLowerCase()
  return entries.filter((e) => e.sourceType === 'MANUAL'
    && (!o.from || day(e) >= o.from) && (!o.to || day(e) <= o.to)
    && (o.kind === 'ALL' || !o.cashId || (o.kind === 'CREDIT' ? isCashIn(e, o.cashId) : !isCashIn(e, o.cashId)))
    && (!t || [String(e.receiptNumber ?? e.entryNumber), e.description, e.status].some((v) => v.toLowerCase().includes(t))))
}

/** Credit adds money to cash and counts as income; debit takes money out and counts as an expense. Two lines: Cash and Other Income / Other Expenses. */
export function receiptBody(o: { credit: boolean; value: number; cashId: string; otherId: string; branchId: string; entryDate: string; description: string }) {
  return {
    branchId: o.branchId, entryDate: o.entryDate, description: o.description.trim(),
    lines: [
      { accountId: o.cashId, debit: o.credit ? o.value : 0, credit: o.credit ? 0 : o.value },
      { accountId: o.otherId, debit: o.credit ? 0 : o.value, credit: o.credit ? o.value : 0 },
    ],
  }
}

/** The body of an in-place receipt edit: the same two lines, rebuilt from the new type, amount and accounts. */
export function receiptUpdateBody(o: { credit: boolean; value: number; cashId: string; otherId: string; entryDate: string; description: string }) {
  const { entryDate, description, lines } = receiptBody({ ...o, branchId: '' })
  return { entryDate, description, lines }
}
