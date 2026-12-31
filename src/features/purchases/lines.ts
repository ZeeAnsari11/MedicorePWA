import { priceAmount, roundPrice, roundMoney } from '@/lib/money'
/**
 * Purchase line calculations, ported unchanged from the web app (apps/web .../purchases/components/purchase-line-utils.ts
 * and purchase-entry-row.tsx). The server recomputes everything; these only drive what the form shows.
 */
export type PurchaseLine = {
  key: string
  productId: string
  productName: string
  batchNumber: string
  expiryDate: string
  quantity: number
  /** Free units from the vendor: they go into stock but are not paid for. */
  bonusQuantity?: number
  purchasePrice: number
  sellingPrice: number
  discountPercent?: number
  taxPercent?: number
  /** Edit only: the batch this line sits on today, how many of its units are already sold or moved, and how many it had. */
  sourceBatchId?: string
  sourceBatchNumber?: string
  sourceQuantity?: number
  soldQuantity?: number
}

export type EntryDraft = {
  productId: string
  batchNumber: string
  expiryDate: string
  quantity: string
  bonusQuantity: string
  purchasePrice: string
  discountPercent: string
  taxPercent: string
  /** CP/TP entry only: the CP typed beside the TP (the rate). */
  costRate: string
}

export const EMPTY_DRAFT: EntryDraft = { productId: '', batchNumber: '', expiryDate: '', quantity: '', bonusQuantity: '', purchasePrice: '', discountPercent: '', taxPercent: '', costRate: '' }

/** The dealer price is the cost price plus this percentage (shared-types DEALER_PRICE_PERCENT). */
export const DEALER_PRICE_PERCENT = 6
export const dealerPriceFromCp = (cp: number): number => roundPrice(cp * (1 + DEALER_PRICE_PERCENT / 100))

/** Lines are identical when the product, batch, expiry, rate, discount and tax are all the same. */
const sameLine = (a: PurchaseLine, b: PurchaseLine) =>
  a.productId === b.productId &&
  a.batchNumber.trim().toLowerCase() === b.batchNumber.trim().toLowerCase() &&
  a.expiryDate.slice(0, 10) === b.expiryDate.slice(0, 10) &&
  a.purchasePrice === b.purchasePrice &&
  (a.discountPercent ?? 0) === (b.discountPercent ?? 0) &&
  (a.taxPercent ?? 0) === (b.taxPercent ?? 0)

/** Identical lines become one: the first keeps its place and takes the others' quantity. */
export function mergeIdenticalLines(lines: PurchaseLine[]): PurchaseLine[] {
  const merged: PurchaseLine[] = []
  for (const line of lines) {
    const twin = merged.find((m) => sameLine(m, line))
    if (!twin) {
      merged.push(line)
      continue
    }
    twin.quantity += line.quantity
    if (line.bonusQuantity) twin.bonusQuantity = (twin.bonusQuantity ?? 0) + line.bonusQuantity
    if (line.sourceQuantity !== undefined) twin.sourceQuantity = (twin.sourceQuantity ?? 0) + line.sourceQuantity
    if (line.soldQuantity !== undefined) twin.soldQuantity = (twin.soldQuantity ?? 0) + line.soldQuantity
  }
  return merged
}

export function lineTotal(line: Pick<PurchaseLine, 'quantity' | 'purchasePrice' | 'discountPercent' | 'taxPercent'>): number {
  const subtotal = roundMoney((line.quantity || 0) * (line.purchasePrice || 0))
  const discount = roundMoney(subtotal * ((line.discountPercent || 0) / 100))
  const taxable = roundMoney(subtotal - discount)
  const tax = roundMoney(taxable * ((line.taxPercent || 0) / 100))
  return roundMoney(taxable + tax)
}

export function todayIso(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

export type EntryErrors = Partial<Record<keyof EntryDraft, string>>

/** The entry row's validation messages, as on the web. */
/** CP and TP both typed: the percentage between them, which becomes the line's Disc % (undefined until both are valid, CP below TP). */
export const cpTpPercent = (tp: number, cp: number): number | undefined => (tp > 0 && cp > 0 && cp < tp ? (1 - cp / tp) * 100 : undefined)

export function validateEntry(draft: EntryDraft, today = todayIso(), bothRates = false): EntryErrors {
  const e: EntryErrors = {}
  if (!draft.productId) e.productId = 'Select a product'
  if (!draft.batchNumber.trim()) e.batchNumber = 'Batch # is required'
  if (!draft.expiryDate) e.expiryDate = 'Expiry is required'
  else if (draft.expiryDate < today) e.expiryDate = 'Expiry cannot be in the past'
  if (!(Number(draft.quantity) > 0)) e.quantity = 'Qty must be greater than 0'
  if (!(Number(draft.purchasePrice) > 0)) e.purchasePrice = bothRates ? 'TP Rate must be greater than 0' : 'Rate must be greater than 0'
  if (bothRates) {
    if (!(Number(draft.costRate) > 0)) e.costRate = 'CP Rate must be greater than 0'
    else if (Number(draft.costRate) >= Number(draft.purchasePrice)) e.costRate = 'CP Rate must be lower than TP Rate'
  }
  for (const field of ['discountPercent', 'taxPercent'] as const) {
    const n = Number(draft[field])
    if (draft[field] !== '' && !(n >= 0 && n <= 100)) e[field] = `${field === 'discountPercent' ? 'Disc' : 'Tax'} % must be 0-100`
  }
  return e
}

/**
 * The percentage used to work out the other price. Rate is TP: CP follows the line's Disc % when it has one, else the
 * branch's "Calculate CP / TP on %". Rate is CP: the TP follows the branch's percentage only.
 */
export const cpPercentFor = (rateBasis: 'TP' | 'CP', discountPercent: string, branchPercent: number): number =>
  rateBasis === 'CP' ? branchPercent : Number(discountPercent) > 0 ? Number(discountPercent) : branchPercent

/** The branch's "Calculate CP / TP on %" (0 when switched off; on with 15 when never set). */
export const branchCpPercent = (b?: { cpPercentEnabled?: boolean; cpPercent?: number }): number => ((b?.cpPercentEnabled ?? true) ? (b?.cpPercent ?? 15) : 0)

/** "TP 90 · DP 95"-style helper text under the rate. */
export function priceHint(rateBasis: 'TP' | 'CP', rate: number, cpPercent: number): string | null {
  if (!(rate > 0) || !(cpPercent > 0)) return null
  return rateBasis === 'CP'
    ? `TP ${priceAmount(roundPrice(rate * (1 + cpPercent / 100)))} · DP ${priceAmount(dealerPriceFromCp(roundPrice(rate)))}`
    : `CP ${priceAmount(roundPrice(rate * (1 - cpPercent / 100)))} · DP ${priceAmount(dealerPriceFromCp(roundPrice(rate * (1 - cpPercent / 100))))}`
}

/** A product whose TP or CP this purchase would change. */
export type PriceChangeRow = { productId: string; name: string; oldCp: number; newCp: number; oldTp: number; newTp: number }

/**
 * Products whose TP or CP this purchase would change; the last line of a product sets them. Rate is CP: TP is the CP plus the
 * branch %. Rate is TP: CP is the rate less the line's Disc % (or the branch % when it has none).
 */
export function buildPriceRows(
  lines: Pick<PurchaseLine, 'productId' | 'purchasePrice' | 'discountPercent'>[],
  products: { id: string; name: string; tp?: number; cp?: number }[],
  rateBasis: 'TP' | 'CP',
  branchPercent: number,
): PriceChangeRow[] {
  const last = new Map<string, (typeof lines)[number]>()
  for (const l of lines) last.set(l.productId, l)
  const rows: PriceChangeRow[] = []
  for (const [productId, l] of last) {
    const product = products.find((p) => p.id === productId)
    if (!product) continue
    const rate = Number(l.purchasePrice)
    const pct = Number(l.discountPercent) > 0 ? Number(l.discountPercent) : branchPercent
    const newCp = rateBasis === 'CP' ? roundPrice(rate) : roundPrice(rate * (1 - pct / 100))
    const newTp = rateBasis === 'TP' ? roundPrice(rate) : roundPrice(newCp * (1 + branchPercent / 100))
    const oldCp = product.cp ?? 0
    const oldTp = product.tp ?? 0
    if (Math.abs(newCp - oldCp) > 0.005 || Math.abs(newTp - oldTp) > 0.005) rows.push({ productId, name: product.name, oldCp, newCp, oldTp, newTp })
  }
  return rows
}

/** A line whose batch number was changed although some of its units are already sold: only the rest moves. */
export const isBatchMove = (l: PurchaseLine) => !!l.sourceBatchId && (l.soldQuantity ?? 0) > 0 && l.batchNumber !== l.sourceBatchNumber

/** The edit screen's checks before saving (the server checks again); null when the lines are fine. */
export function editProblem(lines: PurchaseLine[]): string | null {
  for (const l of lines.filter((x) => x.sourceBatchId && (x.soldQuantity ?? 0) > 0)) {
    if (l.quantity + (l.bonusQuantity ?? 0) < (l.soldQuantity ?? 0)) {
      return `${l.productName}: ${l.soldQuantity} units of batch "${l.sourceBatchNumber}" are already sold, so the quantity cannot go below that.`
    }
    if (isBatchMove(l) && (l.soldQuantity ?? 0) >= (l.sourceQuantity ?? 0)) {
      return `${l.productName}: all units of batch "${l.sourceBatchNumber}" are already sold, so its batch cannot be changed.`
    }
  }
  return null
}

/** Lines of an existing purchase, one per item. */
export function linesFromPurchase(items: { productId: string; productName?: string; batchNumber: string; expiryDate: string; quantity: number; bonusQuantity?: number; purchasePrice: number; sellingPrice: number; discountPercent?: number; taxPercent?: number; batchId?: string; soldQuantity?: number }[]): PurchaseLine[] {
  return items.map((item, index) => ({
    key: `existing-${index}`, productId: item.productId, productName: item.productName ?? '', batchNumber: item.batchNumber, expiryDate: item.expiryDate.slice(0, 10),
    quantity: item.quantity, bonusQuantity: item.bonusQuantity, purchasePrice: item.purchasePrice, sellingPrice: item.sellingPrice,
    discountPercent: item.discountPercent, taxPercent: item.taxPercent,
    sourceBatchId: item.batchId, sourceBatchNumber: item.batchNumber,
    // Units the batch got from this line: paid plus the vendor's bonus.
    sourceQuantity: item.quantity + (item.bonusQuantity ?? 0), soldQuantity: item.soldQuantity ?? 0,
  }))
}
