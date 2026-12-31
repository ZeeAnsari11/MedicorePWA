import { moneyAmount } from '@/lib/money'
import type { PaymentMethod, PaymentStatus } from '../sales/api'

export type PurchaseStatus = 'RECEIVED' | 'DRAFT' | 'CANCELLED'
export type ReturnStatus = 'NONE' | 'PARTIAL' | 'FULL'

export type PurchaseItem = {
  productId: string
  productName?: string
  batchNumber: string
  expiryDate: string
  quantity: number
  bonusQuantity?: number
  purchasePrice: number
  sellingPrice: number
  discountPercent?: number
  taxPercent?: number
  lineTotal: number
  batchId?: string
  soldQuantity?: number
  inStockQuantity?: number
  productDescription?: string
  packing?: string
}

export type Purchase = {
  id: string
  branchId?: string
  vendorId: string
  vendorName?: string
  purchaseNumber: string
  vendorInvoiceNumber?: string
  status: PurchaseStatus
  rateBasis?: 'TP' | 'CP'
  /** Both the CP and the TP were entered on each line: the invoice shows both. */
  cpTpEntry?: boolean
  items: PurchaseItem[]
  subtotal: number
  discountTotal: number
  taxTotal: number
  grandTotal: number
  paymentStatus: PaymentStatus
  amountPaid: number
  advanceApplied?: number
  purchaseDate: string
  notes?: string
  paymentTerms?: string
  isEditable?: boolean
  lockReason?: string
  returnedTotal?: number
  refundedTotal?: number
  returnStatus?: ReturnStatus
  netTotal?: number
}

/** Totals over every purchase matching the filters (absent from older servers). */
export type PurchasesSummary = { billed: number; paid: number; outstanding: number; returned?: number }
export type PaginatedPurchases = { items: Purchase[]; total: number; page: number; limit: number; summary?: PurchasesSummary }

export type PurchasePayment = {
  id: string
  paymentDate: string
  paymentNumber?: string
  amount: number
  method?: PaymentMethod
  reference?: string
  notes?: string
  recordedBy?: string
  isInitial?: boolean
  isAdvance?: boolean
  isDifference?: boolean
  isRefund?: boolean
}

const round2 = (n: number) => Math.round(n * 100) / 100

/** Web rule for the list: what is still owed on a purchase after its returns. */
export const balanceOf = (p: Pick<Purchase, 'grandTotal' | 'returnedTotal' | 'amountPaid'>) => round2(p.grandTotal - (p.returnedTotal ?? 0) - p.amountPaid)

/** Web rule for the detail's outstanding: never below zero. */
export const outstandingOf = (p: Pick<Purchase, 'grandTotal' | 'returnedTotal' | 'amountPaid'>) => Math.max(balanceOf(p), 0)

/** Web rules for recording a payment: 0 < amount ≤ outstanding + 0.01; the request carries the cumulative total paid. */
export function paymentProblem(amount: number, outstanding: number): string | null {
  if (!(amount > 0)) return 'Enter an amount greater than 0'
  if (amount > outstanding + 0.01) return `Amount cannot exceed the outstanding ${moneyAmount(outstanding)}.`
  return null
}
