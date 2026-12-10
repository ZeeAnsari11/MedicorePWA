import { roundMoney } from '@/lib/money'
export type ClaimKind = 'bonus' | 'discount'
export type ClaimStatus = 'unclaimed' | 'claimed' | 'all'

/** One report row (bonus and discount share the shape; each fills its own figures). */
export type ClaimRow = {
  key: string; saleId: string; invoiceNumber: string; saleDate: string; customerName?: string; manufacturerId?: string; manufacturerName: string
  productId: string; productName: string; packing?: string; batchId: string; batchNumber: string; expiry?: string; quantity: number; vendors: string[]
  claimed: boolean; claimNumber?: number
  // bonus
  given?: number; covered?: number; cp?: number; tp?: number; valueCp?: number; valueTp?: number
  // discount
  unitPrice?: number; discountPercent?: number; amount?: number
}
export type ClaimGroup = { manufacturerId?: string; manufacturerName: string; quantity: number; valueCp?: number; valueTp?: number; amount?: number }
export type ClaimReport = { canViewCost?: boolean; rows: ClaimRow[]; groups: ClaimGroup[]; totals: { quantity: number; valueCp?: number; valueTp?: number; amount?: number } }
export type ClaimFilters = { manufacturers: { id: string; name: string }[]; products: { id: string; name: string; packing?: string; manufacturerId?: string }[] }
export type ClaimSummary = { claimNumber: number; createdAt: string; manufacturerName: string; note?: string; lines: number; quantity: number; valueCp?: number; valueTp?: number; amount?: number }
export type ClaimLine = { invoiceNumber: string; saleDate?: string; customerName?: string; productName: string; packing?: string; batchNumber: string; expiry?: string; quantity: number; vendors: string[]; cp?: number; tp?: number; valueCp?: number; valueTp?: number; discountPercent?: number; amount?: number }
export type ClaimDetail = ClaimSummary & { canViewCost?: boolean; items: ClaimLine[] }
export type ClaimCreated = { claims: { claimNumber: number; manufacturerName: string; quantity: number; amount?: number }[] }

export const CLAIM_TEXT: Record<ClaimKind, { title: string; permission: string; description: string; none: string }> = {
  bonus: { title: 'Bonus Claim', permission: 'claim_bonus', description: 'Bonus units given to customers on sales, to claim back from the manufacturer.', none: 'No bonus matches these filters.' },
  discount: { title: 'Discount Claim', permission: 'claim_discount', description: 'Discount given to customers on sales, to claim back from the manufacturer.', none: 'No discount matches these filters.' },
}

/** Calendar day in Pakistan time (UTC+5, no DST), matching the server's day boundaries. */
export const karachiDay = (offsetDays = 0, now = Date.now()) => new Date(now + 5 * 3600_000 + offsetDays * 86400_000).toISOString().slice(0, 10)
export const monthStart = (day: string) => `${day.slice(0, 8)}01`

export const PRESETS = (now = Date.now()): { key: string; label: string; from: string; to: string }[] => [
  { key: 'today', label: 'Today', from: karachiDay(0, now), to: karachiDay(0, now) },
  { key: '7d', label: 'Last 7 days', from: karachiDay(-6, now), to: karachiDay(0, now) },
  { key: '30d', label: 'Last 30 days', from: karachiDay(-29, now), to: karachiDay(0, now) },
  { key: 'month', label: 'This month', from: monthStart(karachiDay(0, now)), to: karachiDay(0, now) },
  { key: 'year', label: 'This year', from: `${karachiDay(0, now).slice(0, 4)}-01-01`, to: karachiDay(0, now) },
]

/** Only unclaimed rows can be ticked; a bonus row with nothing left to claim (all covered by the vendor) cannot either. */
export const isPickable = (kind: ClaimKind, r: ClaimRow) => !r.claimed && (kind === 'discount' || r.quantity > 0)

/** What a claim row is worth to the claim: the label of its first column when no claim number is set. */
export const claimCellLabel = (kind: ClaimKind, r: ClaimRow) => (kind === 'bonus' && r.quantity <= 0 && (r.covered ?? 0) > 0 ? 'Covered by vendor' : '—')

/** The tick-selection narrowed to rows still on the report, so anything that dropped out of the filters is not claimed by mistake. */
export const selectedRows = (kind: ClaimKind, rows: ClaimRow[], picked: Set<string>) => rows.filter((r) => isPickable(kind, r) && picked.has(r.key))

export function reportQuery(q: { from: string; to: string; branchId?: string | null; manufacturerId?: string; productId?: string; status: ClaimStatus }): Record<string, string> {
  const out: Record<string, string> = { from: q.from, to: q.to, status: q.status }
  if (q.branchId) out.branchId = q.branchId
  if (q.manufacturerId) out.manufacturerId = q.manufacturerId
  if (q.productId) out.productId = q.productId
  return out
}

export const claimsBase = (kind: ClaimKind) => `/reports/claim-${kind}`
export const claimToast = (kind: ClaimKind, r: ClaimCreated) =>
  r.claims.map((c) => `Claim #${c.claimNumber} (${c.manufacturerName}, ${kind === 'bonus' ? `${c.quantity} units` : roundMoney(c.amount ?? 0)})`).join(' · ')
