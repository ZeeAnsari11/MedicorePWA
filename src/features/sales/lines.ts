/**
 * Sale line calculations, ported unchanged from the web app (apps/web .../sales/components/sale-line-utils.ts).
 * The server recomputes everything; these only drive what the form shows and which batches it offers.
 */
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
  const subtotal = (line.quantity || 0) * (line.unitPrice || 0)
  const discount = subtotal * ((line.discountPercent || 0) / 100)
  const taxable = subtotal - discount
  const tax = taxable * ((line.taxPercent || 0) / 100)
  return taxable + tax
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

/** Entry-row validation of the web app, as a pure function (messages are the web app's). */
export type EntryDraft = { productId: string; batchId: string; quantity: string; bonusQuantity: string; unitPrice: string; discountPercent: string; taxPercent: string }
export const EMPTY_DRAFT: EntryDraft = { productId: '', batchId: '', quantity: '', bonusQuantity: '', unitPrice: '', discountPercent: '', taxPercent: '' }

export function validateEntry(
  draft: EntryDraft,
  ctx: { unitPrice: string; cp: number; hasProduct: boolean; available: Batch[]; stockKnown: boolean },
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
  const net = (Number(ctx.unitPrice) || 0) * (1 - (Number(draft.discountPercent) || 0) / 100)
  if (ctx.unitPrice === '' || !(price >= 0)) e.unitPrice = 'Price must be 0 or more'
  // We never sell below CP; the discounted price is what counts.
  else if (ctx.hasProduct && Math.round(net * 100) < Math.round(ctx.cp * 100)) e.unitPrice = `Price after discount (${net.toFixed(2)}) is below the cost price ${ctx.cp.toFixed(2)}`
  for (const f of ['discountPercent', 'taxPercent'] as const) {
    const n = Number(draft[f])
    if (draft[f] !== '' && !(n >= 0 && n <= 100)) e[f] = `${f === 'discountPercent' ? 'Disc' : 'Tax'} % must be 0-100`
  }
  return e
}
