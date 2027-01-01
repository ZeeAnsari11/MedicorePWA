import { wholeAmount } from '@/lib/money'
import type { Batch } from './lines'

export type PaymentMethod = 'CASH' | 'CARD' | 'CREDIT' | 'BANK_TRANSFER'
export type PaymentStatus = 'PAID' | 'PARTIAL' | 'UNPAID'
export const PAYMENT_METHODS: { value: PaymentMethod; label: string }[] = [
  { value: 'CASH', label: 'Cash' }, { value: 'CARD', label: 'Card' }, { value: 'CREDIT', label: 'Credit' }, { value: 'BANK_TRANSFER', label: 'Bank transfer' },
]

export type SaleBatchAllocation = { batchId: string; batchNumber: string; expiryDate: string; quantity: number }
export type SaleItem = {
  productId: string; productName: string; quantity: number; unitPrice: number; discountPercent?: number; taxPercent?: number; lineTotal: number
  batchAllocations: SaleBatchAllocation[]; bonusQuantity?: number; bonusAllocations?: SaleBatchAllocation[]; fromChallan?: boolean
  packing?: string; productDescription?: string; /** What this customer last paid for the product. */ lastPrice?: number; priceFlagged?: boolean
  /** An offline booking whose stock had run out when it synced: nothing was deducted; the admin deletes the line before confirming. */ outOfStock?: boolean; /** On an out-of-stock line: units that could be sold now. */ availableQuantity?: number
}
export type Sale = {
  id: string
  branchId?: string
  customerId?: string
  customerName?: string
  customerAddress?: string
  customerCity?: string
  customerTerritory?: string
  customerPhone?: string
  customerLicenseNumber?: string
  customerLicenseExpiry?: string
  /** Only when the customer is set to show it on invoices: the previous balance and the running balance. */
  customerPreviousBalance?: number
  customerOutstandingBalance?: number
  /** Only on an invoice paid from the customer's advance: what is left of it. */
  customerAdvanceBalance?: number
  invoiceNumber: string
  status?: 'PENDING' | 'CONFIRMED'
  orderNumber?: string
  items: SaleItem[]
  subtotal: number; discountTotal: number; taxTotal: number; grandTotal: number
  paymentMethod: PaymentMethod
  paymentStatus: PaymentStatus
  amountPaid: number
  advanceApplied?: number
  saleDate: string
  orderBookerId: string
  orderBookerName: string
  notes?: string
  isEditable?: boolean
  lockReason?: string
  returnedTotal?: number
  refundedTotal?: number
  returnStatus?: 'NONE' | 'PARTIAL' | 'FULL'
  netTotal?: number
}
export type SalesSummary = { orders: number; gross: number; returned: number; net: number; paid: number; remaining: number }
export type PaginatedSales = { items: Sale[]; total: number; page: number; limit: number; summary?: SalesSummary }
export type OrderBooker = { id: string; name: string }
export type LastPrice = { productId: string; price: number | null; date?: string | null }
export type CustomerAdvance = { advanceBalance: number; canApply: boolean }
export type SalePayment = { id: string; paymentDate: string; amount: number; method?: PaymentMethod; reference?: string; notes?: string; isInitial?: boolean; isAdvance?: boolean; isDifference?: boolean; isRefund?: boolean; expenseId?: string; expenseNumber?: number; paymentNumber?: string; recordedBy?: string }

export type { Batch }

const round2 = (n: number) => Math.round(n * 100) / 100

/** Web rules for the list columns: net payable and what is still owed. */
export const netOf = (s: Pick<Sale, 'grandTotal' | 'returnedTotal'>) => round2(s.grandTotal - (s.returnedTotal ?? 0))
export const remainingOf = (s: Pick<Sale, 'grandTotal' | 'returnedTotal' | 'amountPaid' | 'refundedTotal'>) =>
  Math.max(round2(netOf(s) - (s.amountPaid - (s.refundedTotal ?? 0))), 0)

/** Web rules for recording a payment: 0 < amount ≤ outstanding + 0.01; the request carries the cumulative total paid. */
export function paymentProblem(amount: number, outstanding: number): string | null {
  if (!(amount > 0)) return 'Enter an amount greater than 0'
  if (amount > outstanding + 0.5) return `Amount cannot exceed the outstanding ${wholeAmount(outstanding)}.`
  return null
}
