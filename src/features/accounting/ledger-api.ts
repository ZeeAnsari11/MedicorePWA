export type PartyKind = 'customers' | 'vendors'

export type LedgerReference = { type: 'SALE' | 'PURCHASE' | 'PAYMENT' | 'EXPENSE' | 'SALE_RETURN' | 'PURCHASE_RETURN' | 'BONUS_CLAIM' | 'DISCOUNT_CLAIM'; id: string; number: string; partyType?: 'CUSTOMER' | 'VENDOR' }
export type LedgerInvoiceRef = { type: 'SALE' | 'PURCHASE'; id: string; number: string; amount: number }
export type LedgerRow = {
  entryId: string; entryNumber: string; date: string; sourceType: string; documentType: string; description: string
  reference?: LedgerReference; invoices?: LedgerInvoiceRef[]; debit: number; credit: number; runningBalance: number; accountName?: string
}
export type LedgerPage = { openingBalance: number; totalDebit: number; totalCredit: number; closingBalance: number; rows: LedgerRow[]; total: number; page: number; limit: number }
export type PartyLedgerSummary = { openingBalance: number; billed: number; settled: number; returns: number; voids: number; advances: number; other: number; closingBalance: number }
export type PartyLedgerResponse = LedgerPage & { partyId: string; partyName: string; summary: PartyLedgerSummary }
export type PartyBalanceRow = { partyId: string; name: string; territory?: string; accountBalance: number; advanceBalance: number; balance: number; billed?: number; settled?: number; returns?: number }
export type PartyBalancesResponse = { items: PartyBalanceRow[]; total: number; page: number; limit: number; summary?: PartyLedgerSummary }

export type PartyLedgerConfig = {
  kind: PartyKind; singular: string; plural: string; description: string; billedLabel: string; settledLabel: string
  accountLabel: string; positiveHint: string; negativeHint: string
}
export const CUSTOMER_LEDGER: PartyLedgerConfig = {
  kind: 'customers', singular: 'Customer', plural: 'customers', description: 'Invoices, payments, advances, returns and voids per customer, from posted entries.',
  billedLabel: 'Total invoiced', settledLabel: 'Total received', accountLabel: 'Accounts Receivable', positiveHint: 'Customer owes you', negativeHint: 'Credit / advance with you',
}
export const VENDOR_LEDGER: PartyLedgerConfig = {
  kind: 'vendors', singular: 'Vendor', plural: 'vendors', description: 'Purchases, payments, advances, returns and reversals per vendor, from posted entries.',
  billedLabel: 'Total purchased', settledLabel: 'Total paid', accountLabel: 'Accounts Payable', positiveHint: 'You owe the vendor', negativeHint: 'Advance with the vendor',
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const PRESETS: { key: string; label: string; range: (now?: Date) => { from: string; to: string } }[] = [
  { key: 'today', label: 'Today', range: (n = new Date()) => ({ from: iso(n), to: iso(n) }) },
  { key: 'month', label: 'This month', range: (n = new Date()) => ({ from: iso(new Date(n.getFullYear(), n.getMonth(), 1)), to: iso(new Date(n.getFullYear(), n.getMonth() + 1, 0)) }) },
  { key: 'lastMonth', label: 'Last month', range: (n = new Date()) => ({ from: iso(new Date(n.getFullYear(), n.getMonth() - 1, 1)), to: iso(new Date(n.getFullYear(), n.getMonth(), 0)) }) },
  { key: 'year', label: 'This year', range: (n = new Date()) => ({ from: iso(new Date(n.getFullYear(), 0, 1)), to: iso(new Date(n.getFullYear(), 11, 31)) }) },
]
/** Default period for a ledger opened without a range: this month. */
export const defaultRange = (now?: Date) => PRESETS[1].range(now)

/** Where a document opens in the app (sales and purchases open their detail dialog via ?open=). */
export function documentHref(ref: LedgerReference): string {
  switch (ref.type) {
    case 'SALE': return `/sales?open=${ref.id}`
    case 'PURCHASE': return `/purchases?open=${ref.id}`
    case 'PAYMENT': return `${ref.partyType === 'CUSTOMER' ? '/accounting/receipts' : '/accounting/payments'}?open=${ref.id}`
    case 'SALE_RETURN': return `/accounting/returns?open=${ref.id}`
    case 'PURCHASE_RETURN': return `/accounting/returns?mode=purchase&open=${ref.id}`
    case 'BONUS_CLAIM': return `/reports/claim-bonus/claims/${ref.number.replace(/\D/g, '')}`
    case 'DISCOUNT_CLAIM': return `/reports/claim-discount/claims/${ref.number.replace(/\D/g, '')}`
    default: return '/accounting/expenses'
  }
}
/** A customer payment's invoice opens view-only with that payment marked. */
export const invoiceHref = (row: LedgerRow, inv: LedgerInvoiceRef) =>
  inv.type === 'SALE' && row.reference?.type === 'PAYMENT' ? `/sales?open=${inv.id}&readonly=1&payment=${row.reference.id}` : documentHref({ type: inv.type, id: inv.id, number: inv.number })

/** Splits a payment's description around its invoice numbers, so each can be linked; the "Difference 5.00" note is bold. */
export type DescPart = { text: string; invoice?: LedgerInvoiceRef; bold?: boolean }
export function descriptionParts(row: LedgerRow): DescPart[] {
  const bold = (text: string): DescPart[] => {
    const m = /Difference [\d,.]+/.exec(text)
    if (!m) return [{ text }]
    return [{ text: text.slice(0, m.index) }, { text: m[0], bold: true }, { text: text.slice(m.index + m[0].length) }].filter((p) => p.text)
  }
  if (!row.invoices?.length) return bold(row.description)
  const parts: DescPart[] = []
  let rest = row.description
  for (const inv of row.invoices) {
    const at = rest.indexOf(inv.number)
    if (at < 0) continue
    if (at > 0) parts.push({ text: rest.slice(0, at) })
    parts.push({ text: inv.number, invoice: inv })
    rest = rest.slice(at + inv.number.length)
  }
  return parts.length ? [...parts, ...bold(rest)] : bold(row.description)
}
