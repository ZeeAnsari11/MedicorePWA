import { useState } from 'react'
import { btn, btnDanger, inputCls, Modal } from '@/components/ui/Modal'
import { moneyAmount } from '@/lib/money'
import { openPdf } from '../sales/openPdf'
import { CONDITION_LABELS, REASON_LABELS, type Condition, type ReasonCode, type ReturnDocKind, type ReturnMode } from './return-mode'
import { Select } from '@/components/ui/Select'

/** The line items in return mode: tick lines, edit the return qty, see each line's return amount. */
export function ReturnRowsPanel({ ret }: { ret: ReturnMode }) {
  const hasBonus = ret.rows.some((r) => r.bonusOriginal > 0)
  return (
    <div className="space-y-2">
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" aria-label="Select all" checked={ret.allFull} onChange={ret.toggleAll} /> Select all</label>
      <ul className="space-y-2">
        {ret.rows.map((r) => {
          const done = r.returnable <= 0 && r.bonusReturnable <= 0
          return (
            <li key={r.key} className={`rounded-lg border border-neutral-300 p-3 text-sm dark:border-neutral-700 ${done ? 'opacity-50' : ''}`}>
              <label className="flex min-h-11 items-center gap-2 font-medium">
                <input type="checkbox" aria-label={`Return ${r.productName}`} disabled={done} checked={ret.ticked(r)} onChange={() => ret.toggle(r)} />
                {r.productName}
              </label>
              <p className="text-xs text-neutral-500">Batch {r.batchNumber} · Qty {r.original}{hasBonus && r.bonusOriginal ? ` (+${r.bonusOriginal} bonus)` : ''} · Returned {r.returned || r.bonusReturned ? `${r.returned || 0}${r.bonusReturned ? ` (+${r.bonusReturned} bonus)` : ''}` : '—'}</p>
              {done ? <p className="text-xs text-neutral-500">{r.returned >= r.original ? 'Fully returned' : 'Sold, in stock: 0'}</p> : (
                <div className="mt-1 grid grid-cols-2 gap-2">
                  {r.returnable > 0 && (
                    <label className="block text-xs text-neutral-500">Return qty
                      <input className={inputCls} type="number" inputMode="numeric" min={0} max={r.returnable} disabled={!ret.ticked(r)} value={ret.qtyInput(r)} onChange={(e) => ret.setRowQty(r, e.target.value)} />
                    </label>
                  )}
                  {r.bonusReturnable > 0 && (
                    <label className="block text-xs text-neutral-500">Return bonus
                      <input className={inputCls} type="number" inputMode="numeric" min={0} max={r.bonusReturnable} aria-label={`Return bonus ${r.productName}`} disabled={!ret.ticked(r)} value={ret.bonusInput(r)} onChange={(e) => ret.setRowBonus(r, e.target.value)} />
                    </label>
                  )}
                  {ret.kind === 'sale' && (
                    <label className="block text-xs text-neutral-500">Condition
                      <Select className={inputCls} disabled={!ret.ticked(r)} value={ret.condition[r.key] ?? 'RESTOCK'} onChange={(e) => ret.setCondition(r, e.target.value as Condition)}>
                        {(Object.keys(CONDITION_LABELS) as Condition[]).map((c) => <option key={c} value={c}>{CONDITION_LABELS[c]}</option>)}
                      </Select>
                    </label>
                  )}
                  <p className="self-end text-xs text-neutral-500">Return amount <b className="tabular-nums text-neutral-900 dark:text-neutral-100">{ret.ticked(r) ? moneyAmount(ret.amountOf(r)) : '—'}</b></p>
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** Reason / notes / money choice and the live summary shown under the lines in return mode. */
export function ReturnSummaryPanel({ ret }: { ret: ReturnMode }) {
  const s = ret.summary
  const party = ret.kind === 'sale' ? 'customer' : 'vendor'
  return (
    <div className="space-y-3">
      {ret.invalid && <p role="alert" className="text-xs text-red-600 dark:text-red-400">Return quantities must be between 1 and what can still be returned.</p>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-sm">Reason *
          <Select className={inputCls} value={ret.reasonCode} onChange={(e) => ret.setReasonCode(e.target.value as ReasonCode)}>
            {(Object.keys(REASON_LABELS) as ReasonCode[]).map((c) => <option key={c} value={c}>{REASON_LABELS[c]}</option>)}
          </Select>
        </label>
        <label className="block text-sm">Notes (optional)
          <textarea className={inputCls} rows={1} value={ret.notes} onChange={(e) => ret.setNotes(e.target.value)} />
        </label>
      </div>
      {s.excess > 0 && (
        <div className="space-y-1">
          <p className="text-sm">Excess {moneyAmount(s.excess)} over the outstanding balance</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Select className={inputCls} aria-label="Excess settlement" value={ret.mode} onChange={(e) => ret.setMode(e.target.value as 'ADJUST' | 'REFUND')}>
              <option value="ADJUST">Keep as {party} credit</option><option value="REFUND">Refund now</option>
            </Select>
            {ret.mode === 'REFUND' && (
              <Select className={inputCls} aria-label="Refund method" value={ret.method} onChange={(e) => ret.setMethod(e.target.value as typeof ret.method)}>
                <option value="CASH">Cash</option><option value="CARD">Card</option><option value="BANK_TRANSFER">Bank transfer</option>
              </Select>
            )}
          </div>
        </div>
      )}
      <div className="ml-auto max-w-sm space-y-1 rounded-lg border border-neutral-300 bg-neutral-50 p-3 text-sm dark:border-neutral-700 dark:bg-neutral-900">
        <div className="flex justify-between font-medium"><span>Return total</span><span>{moneyAmount(s.returnTotal)}</span></div>
        <div className="flex justify-between"><span className="text-neutral-500">New net total</span><span>{moneyAmount(s.newNet)}</span></div>
        <div className="flex justify-between"><span className="text-neutral-500">New paid</span><span>{moneyAmount(s.newPaid)}</span></div>
        <div className="flex justify-between"><span className="text-neutral-500">New outstanding</span><span>{moneyAmount(s.newOutstanding)}</span></div>
        <p className="pt-1 text-xs text-neutral-500">
          {s.excess <= 0 ? 'Adjusted against the outstanding balance.' : s.refund > 0 ? `Adjusted against outstanding; ${moneyAmount(s.refund)} refunded now.` : `Adjusted against outstanding; excess ${moneyAmount(s.excess)} becomes ${party} credit.`}
        </p>
      </div>
    </div>
  )
}

/** A recorded return as the document's Returns section shows it. */
export type ReturnListItem = {
  id: string; returnNumber?: string; returnDate: string; total?: number; kind?: string
  items: Array<{ productName?: string; batchId?: string; quantity?: number; batchAllocations?: { batchId: string; quantity: number; total?: number }[]; bonusAllocations?: { batchId: string; quantity: number }[] }>
}
const quantityOf = (r: ReturnListItem) => r.items.reduce((sum, i) => sum + (i.quantity ?? [...(i.batchAllocations ?? []), ...(i.bonusAllocations ?? [])].reduce((s, a) => s + a.quantity, 0)), 0)
const namesOf = (r: ReturnListItem) => [...new Set(r.items.map((i) => i.productName).filter((n): n is string => !!n))]
const productsLabel = (r: ReturnListItem) => { const n = namesOf(r); return n.length <= 2 ? n.join(', ') : `${n.slice(0, 2).join(', ')} +${n.length - 2} more` }

/** The "Returns" block on a purchase / sale detail: one row per return with a printable slip. */
export function ReturnsSection({ kind, docId, returns, online }: { kind: ReturnDocKind; docId: string; returns: ReturnListItem[]; online: boolean }) {
  const [error, setError] = useState<string | null>(null)
  if (returns.length === 0) return null
  return (
    <div>
      <h3 className="mb-1 text-sm font-medium">Returns <span className="font-normal text-neutral-500">· {returns.length} {returns.length === 1 ? 'return' : 'returns'}</span></h3>
      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
      <ul className="space-y-1 text-sm">
        {returns.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-2 border-t border-neutral-200 py-1 dark:border-neutral-800">
            <span className="min-w-0">
              <span className="font-medium">{r.returnNumber ?? '—'}</span>{r.kind === 'CANCELLATION' && <span className="ml-2 rounded-full border border-neutral-300 px-2 text-xs">Remainder</span>}
              <span className="block truncate text-xs text-neutral-500">{productsLabel(r) || '—'} · {new Date(r.returnDate).toLocaleDateString()} · Qty {quantityOf(r)} · {moneyAmount(r.total ?? 0)}</span>
            </span>
            <button className={btn} disabled={!online} onClick={() => openPdf(`/${kind === 'purchase' ? 'purchases' : 'sales'}/${docId}/returns/${r.id}/pdf`).catch((e) => setError((e as Error).message))}>Slip</button>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function FullReturnConfirm({ documentNumber, busy, onCancel, onConfirm }: { documentNumber: string; busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  return (
    <Modal title="Full return" onClose={() => !busy && onCancel()} footer={<><button className={btn} disabled={busy} onClick={onCancel}>Cancel</button><button className={btnDanger} disabled={busy} onClick={onConfirm}>{busy ? 'Returning...' : 'Yes, full return'}</button></>}>
      <p className="text-sm">Are you sure you want to make a full return of {documentNumber}? All remaining items will be returned.</p>
    </Modal>
  )
}
