import { useMemo, useState } from 'react'
import type { PaymentMethod } from '../sales/api'

/** The inline "Return items" mode of the purchase and sale detail screens (same rules and wording as the web). */
export type ReturnDocKind = 'sale' | 'purchase'
export type ReasonCode = 'DAMAGED' | 'EXPIRED' | 'WRONG_ITEM' | 'EXCESS' | 'OTHER'
export type Condition = 'RESTOCK' | 'DAMAGED' | 'EXPIRED'
export type SettlementMode = 'ADJUST' | 'REFUND'

export const REASON_LABELS: Record<ReasonCode, string> = { DAMAGED: 'Damaged', EXPIRED: 'Expired', WRONG_ITEM: 'Wrong item', EXCESS: 'Excess', OTHER: 'Other' }
export const CONDITION_LABELS: Record<Condition, string> = { RESTOCK: 'Restock', DAMAGED: 'Damaged', EXPIRED: 'Expired' }

type Alloc = { batchId: string; batchNumber?: string; quantity: number }
/** What the return rows need from a sale or purchase. */
export type ReturnDoc = {
  id: string; branchId?: string; grandTotal: number; amountPaid: number; returnedTotal?: number; refundedTotal?: number
  items: Array<{
    productId: string; productName?: string; quantity: number; lineTotal: number; unitPrice?: number; discountPercent?: number; taxPercent?: number
    batchAllocations?: Alloc[]; bonusAllocations?: Alloc[]; batchId?: string; batchNumber?: string; inStockQuantity?: number
  }>
}
/** Recorded returns of the document (sale returns group batches per item, purchase returns are one batch per item). */
export type ReturnLike = { items: Array<{ batchId?: string; quantity?: number; batchAllocations?: Alloc[]; bonusAllocations?: Alloc[] }> }

export type ReturnRow = {
  key: string; productId: string; productName: string; batchId: string; batchNumber: string
  original: number; returned: number; returnable: number
  /** What one returned unit is worth on the ORIGINAL line (discount and tax included). */
  unitAmount: number
  bonusOriginal: number; bonusReturned: number; bonusReturnable: number
}

const round2 = (v: number) => Math.round(v * 100) / 100

export function returnRows(kind: ReturnDocKind, doc: ReturnDoc, returns: ReturnLike[]): ReturnRow[] {
  const returnedByBatch = new Map<string, number>()
  const add = (k: string, n: number) => returnedByBatch.set(k, (returnedByBatch.get(k) ?? 0) + n)
  for (const ret of returns) {
    for (const i of ret.items) {
      if (kind === 'purchase') { if (i.batchId) add(i.batchId, i.quantity ?? 0) } else {
        for (const a of i.batchAllocations ?? []) add(a.batchId, a.quantity)
        for (const a of i.bonusAllocations ?? []) add(`bonus:${a.batchId}`, a.quantity)
      }
    }
  }
  const out: ReturnRow[] = []
  if (kind === 'purchase') {
    for (const item of doc.items) {
      if (!item.batchId) continue
      const returned = returnedByBatch.get(item.batchId) ?? 0
      out.push({
        key: item.batchId, productId: item.productId, productName: item.productName ?? item.productId, batchId: item.batchId, batchNumber: item.batchNumber ?? '',
        original: item.quantity, returned,
        // Units already sold or moved out of the batch cannot go back to the vendor.
        returnable: Math.max(round2(Math.min(item.quantity - returned, item.inStockQuantity ?? Infinity)), 0),
        unitAmount: item.lineTotal / item.quantity, bonusOriginal: 0, bonusReturned: 0, bonusReturnable: 0,
      })
    }
    return out
  }
  for (const item of doc.items) {
    const unit = (item.unitPrice ?? 0) * (1 - (item.discountPercent ?? 0) / 100) * (1 + (item.taxPercent ?? 0) / 100)
    // One row per batch, carrying both the paid and the free units of that batch.
    const batches = new Map<string, { batchNumber: string; paid: number; free: number }>()
    for (const a of item.batchAllocations ?? []) batches.set(a.batchId, { batchNumber: a.batchNumber ?? '', paid: a.quantity, free: 0 })
    for (const a of item.bonusAllocations ?? []) {
      const b = batches.get(a.batchId) ?? { batchNumber: a.batchNumber ?? '', paid: 0, free: 0 }
      batches.set(a.batchId, { ...b, free: a.quantity })
    }
    for (const [batchId, b] of batches) {
      const returned = returnedByBatch.get(batchId) ?? 0
      const bonusReturned = returnedByBatch.get(`bonus:${batchId}`) ?? 0
      out.push({
        key: batchId, productId: item.productId, productName: item.productName ?? '', batchId, batchNumber: b.batchNumber,
        original: b.paid, returned, returnable: Math.max(round2(b.paid - returned), 0), unitAmount: unit,
        bonusOriginal: b.free, bonusReturned, bonusReturnable: Math.max(round2(b.free - bonusReturned), 0),
      })
    }
  }
  return out
}

export type ReturnSummary = { returnTotal: number; newNet: number; newPaid: number; newOutstanding: number; applied: number; excess: number; refund: number; credit: number }

export function returnSummary(doc: Pick<ReturnDoc, 'grandTotal' | 'amountPaid' | 'returnedTotal' | 'refundedTotal'>, returnTotal: number, mode: SettlementMode): ReturnSummary {
  const returnedTotal = doc.returnedTotal ?? 0
  const refundedTotal = doc.refundedTotal ?? 0
  const outstanding = Math.max(round2(doc.grandTotal - returnedTotal - (doc.amountPaid - refundedTotal)), 0)
  const applied = Math.min(returnTotal, outstanding)
  const excess = round2(returnTotal - applied)
  const refund = mode === 'REFUND' ? excess : 0
  return {
    returnTotal, newNet: round2(doc.grandTotal - returnedTotal - returnTotal), newPaid: round2(doc.amountPaid - refundedTotal - refund),
    newOutstanding: round2(outstanding - applied), applied, excess, refund, credit: round2(excess - refund),
  }
}

type Chosen = { rows: ReturnRow[]; qty: (r: ReturnRow) => number; bonus: (r: ReturnRow) => number }

/** The request body of `POST /sales/:id/returns` or `/purchases/:id/returns`. */
export function returnRequestBody(kind: ReturnDocKind, doc: { branchId?: string }, chosen: Chosen, opts: { reasonCode: ReasonCode; notes: string; mode: SettlementMode; method: PaymentMethod; refund: number; condition: Record<string, Condition> }) {
  const base = {
    branchId: doc.branchId, reasonCode: opts.reasonCode, reason: REASON_LABELS[opts.reasonCode], notes: opts.notes.trim() || undefined,
    settlement: opts.refund > 0 ? { mode: opts.mode, method: opts.method } : { mode: 'ADJUST' as const },
  }
  if (kind === 'purchase') {
    return { ...base, items: chosen.rows.filter((r) => chosen.qty(r) > 0).map((r) => ({ productId: r.productId, batchId: r.batchId, quantity: chosen.qty(r) })) }
  }
  const alloc = (r: ReturnRow, quantity: number) => ({ batchId: r.batchId, quantity, condition: opts.condition[r.key] ?? 'RESTOCK' })
  const byProduct = new Map<string, ReturnRow[]>()
  for (const r of chosen.rows) byProduct.set(r.productId, [...(byProduct.get(r.productId) ?? []), r])
  return {
    ...base,
    items: [...byProduct.entries()].map(([productId, list]) => ({
      productId,
      batchAllocations: list.filter((r) => chosen.qty(r) > 0).map((r) => alloc(r, chosen.qty(r))),
      bonusAllocations: list.some((r) => chosen.bonus(r) > 0) ? list.filter((r) => chosen.bonus(r) > 0).map((r) => alloc(r, chosen.bonus(r))) : undefined,
    })),
  }
}

/** Selection state and settlement maths behind the inline "Return items" mode. */
export function useReturnMode(kind: ReturnDocKind, doc: ReturnDoc | undefined, returns: ReturnLike[]) {
  const [active, setActive] = useState(false)
  // A key present means the row is ticked; null while its qty box is being retyped (empty).
  const [qty, setQty] = useState<Record<string, number | null>>({})
  const [bonusQty, setBonusQty] = useState<Record<string, number | null>>({})
  const [condition, setCondition] = useState<Record<string, Condition>>({})
  const [reasonCode, setReasonCode] = useState<ReasonCode>('OTHER')
  const [notes, setNotes] = useState('')
  const [mode, setMode] = useState<SettlementMode>('ADJUST')
  const [method, setMethod] = useState<PaymentMethod>('CASH')

  const rows = useMemo(() => (doc ? returnRows(kind, doc, returns) : []), [kind, doc, returns])
  const selectable = rows.filter((r) => r.returnable > 0 || r.bonusReturnable > 0)
  const ticked = (r: ReturnRow) => r.key in qty
  const qtyOf = (r: ReturnRow) => qty[r.key] ?? 0
  const bonusOf = (r: ReturnRow) => bonusQty[r.key] ?? 0
  const allFull = selectable.length > 0 && selectable.every((r) => qtyOf(r) === r.returnable && bonusOf(r) === r.bonusReturnable)

  const reset = () => { setQty({}); setBonusQty({}); setCondition({}); setReasonCode('OTHER'); setNotes(''); setMode('ADJUST'); setMethod('CASH') }
  const toggle = (r: ReturnRow) => {
    const next = { ...qty }; const nextBonus = { ...bonusQty }
    if (ticked(r)) { delete next[r.key]; delete nextBonus[r.key] } else { next[r.key] = r.returnable; nextBonus[r.key] = r.bonusReturnable }
    setQty(next); setBonusQty(nextBonus)
  }
  const num = (raw: string) => { const n = Number(raw); return raw === '' || !Number.isFinite(n) ? null : n }
  const toggleAll = () => {
    setQty(allFull ? {} : Object.fromEntries(selectable.map((r) => [r.key, r.returnable])))
    setBonusQty(allFull ? {} : Object.fromEntries(selectable.map((r) => [r.key, r.bonusReturnable])))
  }

  const amountOf = (r: ReturnRow) => round2(qtyOf(r) * r.unitAmount)
  const returnTotal = round2(rows.reduce((sum, r) => sum + qtyOf(r) * r.unitAmount, 0))
  const summary = returnSummary(doc ?? { grandTotal: 0, amountPaid: 0 }, returnTotal, mode)
  // A row may return only free units (paid qty 0), but never nothing at all.
  const invalid = rows.some((r) => ticked(r) && (qty[r.key] === null || bonusQty[r.key] === null || qtyOf(r) < 0 || qtyOf(r) > r.returnable + 0.0001 || bonusOf(r) < 0 || bonusOf(r) > r.bonusReturnable + 0.0001 || qtyOf(r) + bonusOf(r) <= 0))
  const canConfirm = rows.some(ticked) && !invalid

  const bodyFor = (chosen: Chosen, refund: number) => returnRequestBody(kind, doc ?? {}, chosen, { reasonCode, notes, mode, method, refund, condition })
  /** Ticked rows with the typed quantities. */
  const confirmBody = () => bodyFor({ rows: rows.filter(ticked), qty: qtyOf, bonus: bonusOf }, summary.refund)
  /** Everything still returnable on the document in one go (default ADJUST settlement). */
  const fullBody = () => bodyFor({ rows: selectable, qty: (r) => r.returnable, bonus: (r) => r.bonusReturnable }, 0)

  return {
    kind, active, start: () => setActive(true), cancel: () => { reset(); setActive(false) }, finish: () => { reset(); setActive(false) },
    rows, ticked, qtyOf, bonusOf, amountOf, toggle, toggleAll, allFull,
    qtyInput: (r: ReturnRow) => qty[r.key] ?? '', bonusInput: (r: ReturnRow) => bonusQty[r.key] ?? '',
    setRowQty: (r: ReturnRow, raw: string) => setQty({ ...qty, [r.key]: num(raw) }),
    setRowBonus: (r: ReturnRow, raw: string) => setBonusQty({ ...bonusQty, [r.key]: num(raw) }),
    condition, setCondition: (r: ReturnRow, c: Condition) => setCondition({ ...condition, [r.key]: c }),
    reasonCode, setReasonCode, notes, setNotes, mode, setMode, method, setMethod,
    summary, invalid, canConfirm, canFullReturn: selectable.length > 0, confirmBody, fullBody,
  }
}
export type ReturnMode = ReturnType<typeof useReturnMode>
