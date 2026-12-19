/**
 * Sale line calculations, ported unchanged from the web app (apps/web .../sales/components/sale-line-utils.ts).
 * The server recomputes everything; these only drive what the form shows and which batches it offers.
 */
import { priceAmount, roundPrice } from '@/lib/money'
import { dealerPriceFromCp } from '../purchases/lines'

/** Highest TP Sale (default): every unit sells at the highest TP among the product's batches in stock. Batch Wise: each batch sells at its own TP, CP and DP. */
export type SaleRateMode = 'HIGHEST_TP' | 'BATCH_WISE'

export type Batch = {
  id: string
  productId: string
  productName?: string
  batchNumber: string
  expiryDate: string
  quantity: number
  purchasePrice?: number
  sellingPrice?: number
  branchId?: string
}

/** A committed sale line. Lines produced by one entry (split across batches) share a groupId. */
export type SaleLine = {
  key: string
  groupId: string
  productId: string
  productName: string
  batchId: string
  batchNumber: string
  quantity: number
  /** Free units taken from this batch on top of `quantity`; not charged. */
  bonus: number
  unitPrice: number
  discountPercent?: number
  taxPercent?: number
  /** From a delivery challan put into this sale: the stock is already out, so the line is locked and the sale takes none for it. */
  fromChallan?: boolean
  challanNumber?: string
}

/** Batches that can still be sold: stock left and not expired, nearest expiry first. */
export function eligibleBatches(batches: Batch[], now = new Date()): Batch[] {
  const today = new Date(now)
  today.setHours(0, 0, 0, 0)
  return batches
    .filter((b) => b.quantity > 0 && new Date(b.expiryDate) >= today)
    .sort((a, b) => new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime())
}

export function lineTotal(line: Pick<SaleLine, 'quantity' | 'unitPrice' | 'discountPercent' | 'taxPercent'>): number {
  // Rounded to 2 decimals at every step, as the server does, so the form total is exactly what is saved.
  const subtotal = round2((line.quantity || 0) * (line.unitPrice || 0))
  const discount = round2(subtotal * ((line.discountPercent || 0) / 100))
  const taxable = round2(subtotal - discount)
  const tax = round2(taxable * ((line.taxPercent || 0) / 100))
  return round2(taxable + tax)
}

/** Quantity already committed per batch, optionally ignoring the group being edited. */
export function usedByBatch(lines: SaleLine[], excludeGroupId?: string | null): Map<string, number> {
  const used = new Map<string, number>()
  for (const line of lines) {
    if (line.groupId === excludeGroupId) continue
    used.set(line.batchId, (used.get(line.batchId) ?? 0) + line.quantity + line.bonus)
  }
  return used
}

/** Batches with committed quantity subtracted; fully used batches drop out. */
export function withRemainingStock(batches: Batch[], used: Map<string, number>): Batch[] {
  return batches.map((b) => ({ ...b, quantity: b.quantity - (used.get(b.id) ?? 0) })).filter((b) => b.quantity > 0)
}

export type Allocation = { batch: Batch; quantity: number }

/** Covers `quantity` from the chosen batch, then later-expiry batches, then earlier ones. `unmet` = what no batch could cover. */
export function allocateAcrossBatches(available: Batch[], startBatchId: string, quantity: number): { allocations: Allocation[]; unmet: number } {
  const start = Math.max(available.findIndex((b) => b.id === startBatchId), 0)
  const ordered = [...available.slice(start), ...available.slice(0, start)]
  const allocations: Allocation[] = []
  let remaining = quantity
  for (const batch of ordered) {
    if (remaining <= 0) break
    const take = Math.min(batch.quantity, remaining)
    allocations.push({ batch, quantity: take })
    remaining -= take
  }
  return { allocations, unmet: Math.max(remaining, 0) }
}

/** Splits allocations made for "paid + bonus" units: the first `paid` units are sold, the rest are free. One entry per batch. */
export function splitPaidAndBonus(allocations: Allocation[], paid: number): { batch: Batch; quantity: number; bonus: number }[] {
  let left = paid
  return allocations.map(({ batch, quantity }) => {
    const sold = Math.min(quantity, left)
    left -= sold
    return { batch, quantity: sold, bonus: quantity - sold }
  })
}

export const round2 = (n: number) => Math.round(n * 100) / 100

/** The lowest price a line may be sold at: an order booker never below the dealer price (CP + 6%), an admin never below CP. */
export const minPriceOf = (cp: number, isAdmin: boolean) => (isAdmin ? roundPrice(cp) : dealerPriceFromCp(cp))
/** The discounted price is what counts. */
export function belowFloor(unitPrice: string, discountPercent: string, cp: number, isAdmin: boolean): boolean {
  const net = (Number(unitPrice) || 0) * (1 - (Number(discountPercent) || 0) / 100)
  return unitPrice !== '' && Math.round(net * 100) < Math.round(minPriceOf(cp, isAdmin) * 100)
}
/** An order booker is always told the dealer price (the limit they work to); CP is only named to someone who may see prices. */
export const floorMessage = (cp: number, isAdmin: boolean, canViewPrices: boolean) =>
  !isAdmin ? `Below dealer price (${priceAmount(minPriceOf(cp, isAdmin))})` : canViewPrices ? `Below cost (${priceAmount(minPriceOf(cp, isAdmin))})` : 'Below minimum price'

/** Entry-row validation of the web app, as a pure function (messages are the web app's). */
export type EntryDraft = { productId: string; batchId: string; quantity: string; bonusQuantity: string; unitPrice: string; discountPercent: string; taxPercent: string }
export const EMPTY_DRAFT: EntryDraft = { productId: '', batchId: '', quantity: '', bonusQuantity: '', unitPrice: '', discountPercent: '', taxPercent: '' }

export function validateEntry(
  draft: EntryDraft,
  ctx: { unitPrice: string; cp: number; hasProduct: boolean; available: Batch[]; stockKnown: boolean; isAdmin: boolean; canViewPrices: boolean },
): Record<string, string> {
  const e: Record<string, string> = {}
  const qty = Number(draft.quantity) || 0
  const bonus = Number(draft.bonusQuantity) || 0
  const totalAvailable = ctx.available.reduce((s, b) => s + b.quantity, 0)
  if (!draft.productId) e.product = 'Select a product'
  if (draft.bonusQuantity !== '' && !(bonus >= 0)) e.bonusQuantity = 'Bonus must be 0 or more'
  // A line may be bonus only, so Qty can be 0 when a bonus is given.
  if (!(qty >= 0) || qty + bonus <= 0) e.quantity = 'Qty must be greater than 0'
  else if (draft.productId && ctx.stockKnown) {
    if (ctx.available.length === 0) e.quantity = 'No stock available'
    else if (qty + bonus > totalAvailable) e.quantity = `Only ${totalAvailable} in stock${bonus ? ' (qty + bonus)' : ''}`
  }
  const price = Number(ctx.unitPrice)
  if (ctx.unitPrice === '' || !(price >= 0)) e.unitPrice = 'Price must be 0 or more'
  else if (ctx.hasProduct && belowFloor(ctx.unitPrice, draft.discountPercent, ctx.cp, ctx.isAdmin)) e.unitPrice = floorMessage(ctx.cp, ctx.isAdmin, ctx.canViewPrices)
  for (const f of ['discountPercent', 'taxPercent'] as const) {
    const n = Number(draft[f])
    if (draft[f] !== '' && !(n >= 0 && n <= 100)) e[f] = `${f === 'discountPercent' ? 'Disc' : 'Tax'} % must be 0-100`
  }
  return e
}

/** Identical sale lines: the same product, batch, price, discount and tax (quantity and bonus are what get added). */
const sameSaleLine = (a: SaleLine, b: SaleLine) =>
  a.productId === b.productId && a.batchId === b.batchId && a.unitPrice === b.unitPrice &&
  (a.discountPercent ?? 0) === (b.discountPercent ?? 0) && (a.taxPercent ?? 0) === (b.taxPercent ?? 0)

/** Identical lines become one: the first keeps its place and takes the others' quantity and bonus (same as the web). */
export function mergeIdenticalSaleLines(lines: SaleLine[]): SaleLine[] {
  const merged: SaleLine[] = []
  for (const line of lines) {
    // A challan line is locked: it never merges with, or absorbs, another line.
    const twin = line.fromChallan ? undefined : merged.find((m) => !m.fromChallan && sameSaleLine(m, line))
    if (!twin) { merged.push({ ...line }); continue }
    twin.quantity += line.quantity
    twin.bonus += line.bonus
  }
  return merged
}

/** The TP a unit sells at: the batch's own TP when Batch Wise; else the highest TP among the batches in stock (a batch with no TP counts as the product's TP). */
export function saleRate(mode: SaleRateMode, batch: Batch | undefined, inStock: Batch[], productTp: number): number {
  if (mode === 'BATCH_WISE') return batch?.sellingPrice ?? productTp
  const prices = inStock.filter((b) => b.quantity > 0).map((b) => b.sellingPrice ?? productTp)
  return prices.length ? Math.max(...prices) : productTp
}

/** The CP the minimum price works from: the batch's own CP when Batch Wise, else the product's CP. */
export const saleCost = (mode: SaleRateMode, batch: Batch | undefined, productCp: number): number =>
  mode === 'BATCH_WISE' ? batch?.purchasePrice ?? productCp : productCp
