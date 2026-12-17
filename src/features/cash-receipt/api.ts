import { ApiError } from '@/api/client'

/**
 * The sheet works for sales (cash receipt, T-0001) and purchases (bulk purchase receipt / vendor payments, PT-0001).
 * The purchase API speaks vendors; the screen speaks customers, so purchase responses are mapped to the same shapes.
 */
export type ReceiptKind = 'sale' | 'purchase'

export const RECEIPT_KIND = {
  sale: { root: '/sales/cash-receipts', lookup: '/sales/invoices/lookup', outstanding: '/sales/invoices/outstanding-parties', prefix: 'T-', permission: 'cash_receipt' },
  purchase: { root: '/purchases/cash-payments', lookup: '/purchases/invoices/lookup', outstanding: '/purchases/invoices/outstanding-parties', prefix: 'PT-', permission: 'cash_payment' },
} as const

/** Wording of the two kinds of sheet. */
export const KIND_TEXT = {
  sale: { title: 'Cash Receipts', party: 'Customer', invoiceCol: 'S-Invoice', settledCol: 'S-I-Received', saved: 'receipt', branchHint: 'Select a branch to enter receipts.', balCol: 'Cust. Bal.', listTitle: 'Cash Receipts Logs', numberCol: 'CR Transaction #', newLabel: 'New Cash Receipt' },
  purchase: { title: 'Vendor Payments', party: 'Vendor', invoiceCol: 'P-Invoice', settledCol: 'P-I-Paid', saved: 'payment', branchHint: 'Select a branch to enter payments.', balCol: 'Vendor Bal.', listTitle: 'Vendor Payments Logs', numberCol: 'CP Transaction #', newLabel: 'New Purchase Receipt' },
} as const

export type LookupInvoice = {
  id: string; invoiceNumber: string; saleDate: string; customerId: string; customerName: string; customerTerritory?: string
  grandTotal: number; netTotal: number; received: number; balance: number; payable: boolean; customerBalance: number
}
export type OutstandingParty = { id: string; name: string; phone?: string; territory?: string; openInvoices: number; due: number }
export type CashReceiptResult = {
  id: string; voucherNumber: string; transactionNumber?: string; version?: number; date: string; method: string; count: number; total: number
  rows: { entryId?: string; invoiceId: string; invoiceNumber: string; customerName: string; amount: number; difference?: number }[]
}
export type CashTransactionRow = {
  entryId: string; invoiceId: string; invoiceNumber: string; customerId: string; customerName: string; saleDate: string; customerBalance: number
  voucherAmount: number; received: number; balance: number; amount: number; difference?: number; paymentVoided: boolean; invoicePaid?: boolean
}
export type CashTransaction = { id: string; transactionNumber: string; voucherNumber: string; branchId: string; version: number; date: string; method: string; total: number; differenceTotal?: number; rows: CashTransactionRow[] }
export type CashTransactionSummary = { id: string; transactionNumber: string; voucherNumber: string; branchId: string; date: string; count: number; total: number; customers: string[]; version: number; editedAt: string | null }
export type PaginatedTransactions = { items: CashTransactionSummary[]; total: number; page: number; limit: number }
export type CashRowError = { invoiceId: string; reason: string }

// --- the purchase API's shapes, mapped to the sale ones (as the web does) ---
type LookupPurchase = { id: string; invoiceNumber: string; purchaseDate: string; vendorId: string; vendorName: string; grandTotal: number; netTotal: number; paid: number; balance: number; payable: boolean; vendorBalance: number }
type PaymentResult = Omit<CashReceiptResult, 'rows'> & { rows: (Omit<CashReceiptResult['rows'][number], 'customerName'> & { vendorName: string })[] }
type PaymentRow = Omit<CashTransactionRow, 'customerId' | 'customerName' | 'saleDate' | 'customerBalance' | 'received'> & { vendorId: string; vendorName: string; purchaseDate: string; vendorBalance: number; paid: number }
type PaymentTransaction = Omit<CashTransaction, 'rows'> & { rows: PaymentRow[]; lump?: boolean; lumpEntries?: Array<{ vendorId: string; vendorName: string; amount: number; reference?: string }> }
type PaymentSummary = Omit<CashTransactionSummary, 'customers'> & { vendors: string[] }

export const lookupOf = (p: LookupPurchase): LookupInvoice => ({ id: p.id, invoiceNumber: p.invoiceNumber, saleDate: p.purchaseDate, customerId: p.vendorId, customerName: p.vendorName, grandTotal: p.grandTotal, netTotal: p.netTotal, received: p.paid, balance: p.balance, payable: p.payable, customerBalance: p.vendorBalance })
export const resultOf = (r: PaymentResult): CashReceiptResult => ({ ...r, rows: r.rows.map(({ vendorName, ...row }) => ({ ...row, customerName: vendorName })) })
export const transactionOf = (t: PaymentTransaction): CashTransaction => ({ ...t, rows: t.rows.map(({ vendorId, vendorName, purchaseDate, vendorBalance, paid, ...row }) => ({ ...row, customerId: vendorId, customerName: vendorName, saleDate: purchaseDate, customerBalance: vendorBalance, received: paid })) })
export const summaryOf = (s: PaymentSummary): CashTransactionSummary => { const { vendors, ...rest } = s; return { ...rest, customers: vendors } }
export type { LookupPurchase, PaymentResult, PaymentTransaction, PaymentSummary }

// --- sheet rows ---
export type SheetRow = {
  key: string
  /** Set for an entry loaded from a saved transaction; absent for a row added in this session. */
  entryId?: string
  invoiceId: string; invoiceNumber: string; customerId: string; customerName: string
  /** Customer balance as looked up when the first row of that customer was added. */
  customerBalance: number
  saleDate: string; voucherAmount: number; received: number; balance: number
  amount: string
  /** Written off so the invoice is settled; booked to the branch's Difference > Sales Difference. */
  difference: string
  /** The invoice is fully paid, so this saved entry is final: it can be removed but no longer edited. */
  locked?: boolean
  error?: string
}

export const VOIDED = 'Its payment was voided elsewhere; remove this entry'
export const num = (raw: string) => Number(raw) || 0
export const round2 = (n: number) => Math.round(n * 100) / 100
export const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

let seq = 0
const newKey = () => `row-${Date.now()}-${++seq}`

export const rowsOfTransaction = (tx: CashTransaction): SheetRow[] =>
  tx.rows.map((r) => ({
    key: r.entryId, entryId: r.entryId, invoiceId: r.invoiceId, invoiceNumber: r.invoiceNumber, customerId: r.customerId, customerName: r.customerName,
    customerBalance: r.customerBalance, saleDate: r.saleDate, voucherAmount: r.voucherAmount, received: r.received,
    // The most this entry can be set to: what is still owed plus its own amount.
    balance: r.balance, amount: String(r.amount), difference: r.difference ? String(r.difference) : '',
    locked: !!r.invoicePaid, error: r.paymentVoided ? VOIDED : undefined,
  }))

/** A sheet row for an invoice from the lookup; amount and difference are typed by the user (blank until then). */
export const rowOfInvoice = (inv: LookupInvoice, amount = '', difference = ''): SheetRow => ({
  key: newKey(), invoiceId: inv.id, invoiceNumber: inv.invoiceNumber, customerId: inv.customerId, customerName: inv.customerName,
  customerBalance: inv.customerBalance, saleDate: inv.saleDate, voucherAmount: inv.netTotal, received: inv.received, balance: inv.balance, amount, difference,
})

export function amountError(raw: string, balance: number, differenceRaw = '', money = (n: number) => n.toFixed(0)): string | undefined {
  const n = Number(raw)
  if (raw.trim() === '' || Number.isNaN(n) || n <= 0) return 'Enter an amount greater than 0'
  if (!Number.isInteger(n)) return 'Enter a whole number'
  const d = differenceRaw.trim() === '' ? 0 : Number(differenceRaw)
  if (Number.isNaN(d) || d < 0) return 'Difference must be 0 or more'
  if (!Number.isInteger(d)) return 'Enter a whole number'
  if (n + d > balance + 0.005) return d > 0 ? `Amount plus difference cannot exceed the balance of ${money(balance)}` : `Cannot exceed the balance of ${money(balance)}`
  return undefined
}

/** Customer balance as of each row: the base balance minus the amounts entered in rows above for the same customer. */
export function runningBalances(rows: SheetRow[]): { custBal: number; finalBal: number }[] {
  const entered = new Map<string, number>()
  const base = new Map<string, number>()
  return rows.map((r) => {
    if (!base.has(r.customerId)) base.set(r.customerId, r.customerBalance)
    const before = round2(base.get(r.customerId)! - (entered.get(r.customerId) ?? 0))
    // What the row settles: cash plus the difference written off.
    const amt = num(r.amount) + num(r.difference)
    entered.set(r.customerId, (entered.get(r.customerId) ?? 0) + amt)
    return { custBal: before, finalBal: round2(before - amt) }
  })
}

/** `T-0001`, `t-1` and `1` all mean the same transaction; anything else is not a transaction number. */
export function normalizeTransactionNumber(raw: string, kind: ReceiptKind = 'sale'): string | null {
  const m = (kind === 'purchase' ? /^(?:pt-?)?(\d{1,9})$/i : /^(?:t-?)?(\d{1,9})$/i).exec(raw.trim())
  return m ? `${RECEIPT_KIND[kind].prefix}${m[1].padStart(4, '0')}` : null
}

/** Failing rows from a rejected save (400 with `errors[]`), if the error carries them. */
export function rowErrorsOf(error: unknown): CashRowError[] {
  const errors = error instanceof ApiError ? (error.body as { errors?: unknown } | undefined)?.errors : undefined
  return Array.isArray(errors) ? (errors as CashRowError[]) : []
}

/** A transaction being edited: its number and the version the edit was loaded at. */
export type Editing = { number: string; version: number; voucherNumber: string }
