export type ReturnKind = 'sale' | 'purchase'
export type ReturnSettlement = { mode?: string; method?: string; appliedToOutstanding: number; refundAmount: number; creditAmount: number }
type Alloc = { batchId: string; batchNumber?: string; quantity: number; condition?: string; total?: number }
export type ReturnRecord = {
  id: string; returnNumber?: string; returnDate: string; kind?: 'RETURN' | 'CANCELLATION'; total?: number; reason?: string; notes?: string; settlement?: ReturnSettlement
  saleId?: string; invoiceNumber?: string; customerName?: string
  purchaseId?: string; purchaseNumber?: string; vendorName?: string
  items: { productId: string; productName?: string; batchId?: string; batchNumber?: string; quantity?: number; total?: number; batchAllocations?: Alloc[]; bonusAllocations?: Alloc[] }[]
}
export type ReturnableBatch = { batchId: string; batchNumber: string; originalQuantity: number; alreadyReturned: number; returnable: number }
export type ReturnableSaleItem = { productId: string; productName: string; batchAllocations: ReturnableBatch[] }
export type ReturnablePurchaseItem = ReturnableBatch & { productId: string; productName: string }
export type ReturnRow = { key: string; productId: string; batchId: string; product: string; batch: string; original: number; returned: number; returnable: number }

const whole = (n: number) => n.toFixed(0)

/** How the return was settled: taken off the invoice, refunded (with the method) and/or left as credit. */
export function settlementLabel(r: Pick<ReturnRecord, 'settlement'>): string {
  const s = r.settlement
  if (!s) return '—'
  const parts: string[] = []
  if (s.appliedToOutstanding > 0.005) parts.push(`${whole(s.appliedToOutstanding)} off invoice`)
  if (s.refundAmount > 0.005) parts.push(`${whole(s.refundAmount)} refunded${s.method ? ` (${s.method})` : ''}`)
  if (s.creditAmount > 0.005) parts.push(`${whole(s.creditAmount)} credit`)
  return parts.length ? parts.join(', ') : s.mode === 'REFUND' ? 'Refund' : 'Adjusted'
}

/** One row per batch: what was sold/received, what is already back, what can still return. */
export function returnRows(kind: ReturnKind, sale: ReturnableSaleItem[], purchase: ReturnablePurchaseItem[]): ReturnRow[] {
  if (kind === 'sale') return sale.flatMap((i) => i.batchAllocations.map((b) => ({ key: `${i.productId}:${b.batchId}`, productId: i.productId, batchId: b.batchId, product: i.productName, batch: b.batchNumber, original: b.originalQuantity, returned: b.alreadyReturned, returnable: b.returnable })))
  return purchase.map((i) => ({ key: `${i.productId}:${i.batchId}`, productId: i.productId, batchId: i.batchId, product: i.productName, batch: i.batchNumber, original: i.originalQuantity, returned: i.alreadyReturned, returnable: i.returnable }))
}

export const clampQty = (v: number, max: number) => Math.max(0, Math.min(Number.isFinite(v) ? Math.floor(v) : 0, max))

/** Request body: sale returns group batches under their product, purchase returns are one line per batch. Rows with no quantity are dropped. */
export function returnBody(kind: ReturnKind, docId: string, rows: ReturnRow[], qty: Record<string, number>, reason: string, returnDate: string) {
  const picked = rows.filter((r) => (qty[r.key] ?? 0) > 0)
  const common = { reason: reason.trim() || undefined, returnDate }
  if (kind === 'purchase') return { purchaseId: docId, items: picked.map((r) => ({ productId: r.productId, batchId: r.batchId, quantity: qty[r.key] })), ...common }
  const byProduct = new Map<string, { productId: string; batchAllocations: { batchId: string; quantity: number }[] }>()
  for (const r of picked) {
    const item = byProduct.get(r.productId) ?? { productId: r.productId, batchAllocations: [] }
    item.batchAllocations.push({ batchId: r.batchId, quantity: qty[r.key] })
    byProduct.set(r.productId, item)
  }
  return { saleId: docId, items: [...byProduct.values()], ...common }
}

export function returnTotals(list: ReturnRecord[]) {
  const sum = (a: ReturnRecord[]) => a.reduce((n, r) => n + (r.total ?? 0), 0)
  const cancelled = list.filter((r) => r.kind === 'CANCELLATION')
  const returned = list.filter((r) => r.kind !== 'CANCELLATION')
  return { count: returned.length, returned: sum(returned), cancelled: sum(cancelled) }
}

export const inRange = (iso: string, from: string, to: string) => {
  const d = new Date(iso).toLocaleDateString('en-CA')
  return (!from || d >= from) && (!to || d <= to)
}
