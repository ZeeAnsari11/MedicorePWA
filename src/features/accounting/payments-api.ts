import type { PaymentMethod } from '../sales/api'

export type PartyType = 'CUSTOMER' | 'VENDOR'
export type PaymentAllocation = { invoiceType: 'SALE' | 'PURCHASE'; invoiceId: string; invoiceNumber?: string; amount: number }
export type Payment = {
  id: string; branchId?: string; partyType: PartyType; partyId: string; partyName?: string; amount: number; method: PaymentMethod
  accountId: string; accountName?: string; paymentDate: string; reference?: string; notes?: string; allocations: PaymentAllocation[]
  differenceAmount?: number; unallocatedAmount: number; receipt?: { transactionNumber?: string; voucherNumber: string }
  paymentNumber?: string; displayReference?: string; deletedAt: string | null
}
export type Account = { id: string; code: string; name: string; type: string; systemKey?: string; isActive: boolean }

/** Accounts that are not a place money is received into or paid out of. */
const NON_PAYMENT_SYSTEM_KEYS = new Set(['ACCOUNTS_RECEIVABLE', 'INVENTORY', 'VENDOR_ADVANCES'])
/** Asset accounts money can be received into or paid from. */
export const paymentAccounts = (accounts: Account[]) => accounts.filter((a) => a.type === 'ASSET' && a.isActive && !NON_PAYMENT_SYSTEM_KEYS.has(a.systemKey ?? ''))
/** No account to pick: cash goes to the Cash account, card and bank transfer to the Bank account. */
export function paymentAccountId(accounts: Account[], method: PaymentMethod): string {
  const key = method === 'CASH' ? 'CASH' : 'BANK'
  return paymentAccounts(accounts).find((a) => a.systemKey === key)?.id ?? ''
}

export type OpenInvoice = { invoiceType: 'SALE' | 'PURCHASE'; invoiceId: string; invoiceNumber: string; outstanding: number }

export type PaymentTotals = { count: number; amount: number; unapplied: number; difference: number }
/** Voided entries are not counted. */
export function totalsOf(payments: Payment[]): PaymentTotals {
  const live = payments.filter((p) => !p.deletedAt)
  const sum = (f: (p: Payment) => number) => live.reduce((n, p) => n + f(p), 0)
  return { count: live.length, amount: sum((p) => p.amount), unapplied: sum((p) => p.unallocatedAmount ?? 0), difference: sum((p) => p.differenceAmount ?? 0) }
}

/** What the payment was for; an advance says so even when no note was typed. */
export function descriptionOf(p: Payment, money = (n: number) => n.toFixed(0)): string {
  if (p.notes) return p.notes
  if (p.unallocatedAmount > 0.01) return p.allocations.length > 0 ? `Includes advance of ${money(p.unallocatedAmount)}` : p.partyType === 'CUSTOMER' ? 'Advance received' : 'Advance payment'
  return ''
}

/** What stays unallocated is held as an advance; the dialog's wording for it. */
export function advanceLabel(partyType: PartyType, allocated: number, remainder: number, money = (n: number) => n.toFixed(0)): string {
  return allocated > 0.005 ? `Includes advance of ${money(remainder)}` : partyType === 'CUSTOMER' ? 'Advance received' : 'Advance payment'
}

/** Is this date inside the (optional) from / to range? Compares calendar days. */
export const inDateRange = (iso: string, from: string, to: string) => {
  const d = iso.slice(0, 10)
  return (!from || d >= from) && (!to || d <= to)
}
