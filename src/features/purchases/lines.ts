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
}

export const EMPTY_DRAFT: EntryDraft = { productId: '', batchNumber: '', expiryDate: '', quantity: '', bonusQuantity: '', purchasePrice: '', discountPercent: '', taxPercent: '' }

/** The dealer price is the cost price plus this percentage (shared-types DEALER_PRICE_PERCENT). */
export const DEALER_PRICE_PERCENT = 6
export const dealerPriceFromCp = (cp: number): number => Math.round(cp * (1 + DEALER_PRICE_PERCENT / 100))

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
  }
  return merged
}

export function lineTotal(line: Pick<PurchaseLine, 'quantity' | 'purchasePrice' | 'discountPercent' | 'taxPercent'>): number {
  const subtotal = Math.round((line.quantity || 0) * (line.purchasePrice || 0))
  const discount = Math.round(subtotal * ((line.discountPercent || 0) / 100))
  const taxable = subtotal - discount
  const tax = Math.round(taxable * ((line.taxPercent || 0) / 100))
  return taxable + tax
}

export function todayIso(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

export type EntryErrors = Partial<Record<keyof EntryDraft, string>>

/** The entry row's validation messages, as on the web. */
export function validateEntry(draft: EntryDraft, today = todayIso()): EntryErrors {
  const e: EntryErrors = {}
  if (!draft.productId) e.productId = 'Select a product'
  if (!draft.batchNumber.trim()) e.batchNumber = 'Batch # is required'
  if (!draft.expiryDate) e.expiryDate = 'Expiry is required'
  else if (draft.expiryDate < today) e.expiryDate = 'Expiry cannot be in the past'
  if (!(Number(draft.quantity) > 0)) e.quantity = 'Qty must be greater than 0'
  if (draft.purchasePrice === '' || !(Number(draft.purchasePrice) >= 0)) e.purchasePrice = 'Rate must be 0 or more'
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
    ? `TP ${Math.round(rate / (1 - cpPercent / 100))} · DP ${dealerPriceFromCp(Math.round(rate))}`
    : `CP ${Math.round(rate * (1 - cpPercent / 100))} · DP ${dealerPriceFromCp(Math.round(rate * (1 - cpPercent / 100)))}`
}

export type PriceChangeRow = { productId: string; name: string; oldPrice: number; newPrice: number }

/** Decreases vs the vendor's linked price (the highest rate entered per product); the server applies increases itself. */
export function buildPriceRows(
  lines: Pick<PurchaseLine, 'productId' | 'purchasePrice'>[],
  links: { productId: string; purchasePrice: number }[],
  names: Map<string, string>,
): PriceChangeRow[] {
  const highest = new Map<string, number>()
  for (const l of lines) highest.set(l.productId, Math.max(highest.get(l.productId) ?? 0, Number(l.purchasePrice)))
  const rows: PriceChangeRow[] = []
  for (const [productId, newPrice] of highest) {
    const link = links.find((vp) => vp.productId === productId)
    const name = names.get(productId)
    if (!link || name === undefined || newPrice >= link.purchasePrice) continue
    rows.push({ productId, name, oldPrice: link.purchasePrice, newPrice })
  }
  return rows
}
