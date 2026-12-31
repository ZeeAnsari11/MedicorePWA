import { useState } from 'react'
import { useNavigate } from 'react-router'
import { useAuth } from '@/auth/auth-store'
import { can, isAdmin } from '@/auth/permissions'
import { DataNotice } from '@/components/ui/DataNotice'
import { btn, btnPrimary, inputCls, Modal } from '@/components/ui/Modal'
import { LoadingState } from '@/components/ui/States'
import { useOnline } from '@/hooks/useOnline'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import type { PaymentMethod } from '../sales/api'
import { openPdf } from '../sales/openPdf'
import { moneyAmount, priceAmount, roundPrice, wholeAmount } from '@/lib/money'
import { FullReturnConfirm, ReturnRowsPanel, ReturnsSection, ReturnSummaryPanel, type ReturnListItem } from '../returns/ReturnParts'
import { useReturnMode } from '../returns/return-mode'
import { outstandingOf, paymentProblem, type Purchase, type PurchasePayment } from './api'
import { Select } from '@/components/ui/Select'
import { formatPacking } from '@/lib/packing'

const today = () => new Date().toISOString().slice(0, 10)
const METHODS: { value: PaymentMethod; label: string }[] = [{ value: 'CASH', label: 'Cash' }, { value: 'CARD', label: 'Card' }, { value: 'BANK_TRANSFER', label: 'Bank transfer' }]
const METHOD_LABEL: Record<string, string> = { CASH: 'Cash', CARD: 'Card', CREDIT: 'Credit', BANK_TRANSFER: 'Bank transfer' }

/** What a payment row is called (the web's wording). */
const paymentKind = (p: PurchasePayment) =>
  p.isRefund ? `Refund${p.method ? ` · ${METHOD_LABEL[p.method]}` : ''}` : p.isDifference ? 'Difference (Purchase Discount)' : p.isAdvance ? 'Paid from advance' : p.isInitial ? 'Paid at purchase' : p.method ? METHOD_LABEL[p.method] : '—'

const round2 = (n: number) => Math.round(n * 100) / 100
const signedWhole = (sign: '+' | '-', n: number) => (n > 0 ? `${sign}${moneyAmount(n)}` : moneyAmount(n))
const chip = 'rounded-full border border-neutral-300 px-2 py-0.5 text-xs dark:border-neutral-700'
const STATUS_TONE: Record<string, string> = { PAID: 'bg-teal-100 text-teal-900 dark:bg-teal-900/40 dark:text-teal-100', PARTIAL: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100', UNPAID: 'bg-neutral-200 text-neutral-800 dark:bg-neutral-800 dark:text-neutral-200' }
/** The chosen day with the current time of day, so same-day payments sort and display sensibly (as the web sends it). */
const paymentDateTime = (day: string) => { const now = new Date(); const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d, now.getHours(), now.getMinutes(), now.getSeconds()).toISOString() }

/** Purchase detail: lines, totals, payments, returns, record a payment, return items, PDF. Same rules and wording as the web app. */
export function PurchaseDetailDialog({ purchaseId, onClose }: { purchaseId: string; onClose: () => void }) {
  const { record } = useAuth()
  const online = useOnline()
  const nav = useNavigate()
  const purchase = useApiQuery<Purchase>(`/purchases/${purchaseId}`)
  const payments = useApiQuery<PurchasePayment[]>(`/purchases/${purchaseId}/payments`)
  const returnsQ = useApiQuery<ReturnListItem[]>(`/purchases/${purchaseId}/returns`)
  const p = purchase.data
  const returns = Array.isArray(returnsQ.data) ? returnsQ.data : []
  const rows = Array.isArray(payments.data) ? payments.data : []
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmFull, setConfirmFull] = useState(false)
  const ret = useReturnMode('purchase', p ? { ...p, items: p.items.map((i) => ({ ...i, unitPrice: i.purchasePrice })) } : undefined, returns)

  const netTotal = p ? round2(p.grandTotal - (p.returnedTotal ?? 0)) : 0
  const outstanding = p ? outstandingOf(p) : 0
  // Written off at a bulk purchase receipt: counted in the paid total, but not money paid out.
  const differenceTotal = round2(rows.filter((r) => r.isDifference).reduce((s, r) => s + r.amount, 0))
  // Editable only while no payment or return exists; the server decides and says why when it is not.
  const canEdit = p?.isEditable === true && can(record, 'purchases:update')
  const canReturn = !!p && p.status !== 'CANCELLED' && p.returnStatus !== 'FULL' && can(record, 'purchases:return')
  const canPay = !!p && p.status !== 'CANCELLED' && isAdmin(record) && can(record, 'purchases:record_payment') && outstanding > 0.01

  // What the user typed, tied to the balance it was typed against: once a payment or return changes the outstanding,
  // the box starts again instead of keeping a stale amount.
  const [typed, setTyped] = useState<{ outstanding: number; value: string } | null>(null)
  const amountText = typed?.outstanding === outstanding ? typed.value : '0'
  const amount = Number(amountText)
  const [method, setMethod] = useState<PaymentMethod>('CASH')
  const [day, setDay] = useState(today())
  const [reference, setReference] = useState('')
  const invalidAmount = !(amount > 0) || amount > outstanding + 0.5

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setMessage(null)
    try { await fn(); invalidateApi(); return true } catch (e) { setMessage((e as Error).message); return false } finally { setBusy(false) }
  }

  const recordPayment = async () => {
    if (!p) return
    const problem = paymentProblem(amount, outstanding)
    if (problem) return setMessage(problem)
    const ok = await run(() => performWrite({
      label: `Payment ${wholeAmount(amount)} · ${p.purchaseNumber}`, type: 'purchases.payment', entity: 'purchases',
      request: { method: 'PATCH', path: `/purchases/${p.id}/payment`, body: { paymentStatus: p.paymentStatus, amountPaid: round2(p.amountPaid + amount), method, paymentDate: paymentDateTime(day), reference: reference.trim() || undefined } },
    }))
    if (ok) { setTyped(null); setReference(''); setDay(today()) }
  }

  const submitReturn = (body: unknown) => run(() => performWrite({
    label: `Purchase return · ${p?.purchaseNumber ?? ''}`, type: 'returns.purchase', entity: 'returns',
    request: { method: 'POST', path: `/purchases/${purchaseId}/returns`, body },
  }))

  const returnedQty = (batchId?: string) => (batchId ? returns.reduce((sum, r) => sum + r.items.filter((i) => i.batchId === batchId).reduce((s, i) => s + (i.quantity ?? 0), 0), 0) : 0)
  // Value that came back on a line (the share of its total, tax included, recorded by each return).
  const returnedAmount = (batchId?: string) => (batchId ? returns.reduce((sum, r) => sum + r.items.filter((i) => i.batchId === batchId).reduce((s, i) => s + ((i as { total?: number }).total ?? 0), 0), 0) : 0)
  const items = p?.items ?? []
  const showBonus = items.some((i) => (i.bonusQuantity ?? 0) > 0)
  const showReturn = items.some((i) => returnedQty(i.batchId) > 0)
  const showDiscount = items.some((i) => (i.discountPercent ?? 0) > 0)
  const showTax = items.some((i) => (i.taxPercent ?? 0) > 0)
  const showDescription = items.some((i) => !!i.productDescription)
  const showPacking = items.some((i) => !!i.packing)

  const footer = ret.active ? (
    <>
      <button className={btn} disabled={busy} onClick={ret.cancel}>Cancel</button>
      <button className={btnPrimary} disabled={busy || !ret.canConfirm} onClick={async () => { if (await submitReturn(ret.confirmBody())) ret.finish() }}>{busy ? 'Saving...' : 'Confirm return'}</button>
    </>
  ) : (
    <>
      {canEdit && p && <button className={btn} onClick={() => nav(`/purchases/${p.id}/edit`)}>Edit</button>}
      {canReturn && <button className={btn} onClick={ret.start}>Return items</button>}
      {p && <button className={btn} disabled={!online || busy} onClick={() => void run(() => openPdf(`/purchases/${p.id}/pdf`))}>Purchase Invoice</button>}
      {canReturn && ret.canFullReturn && <button className="rounded-lg border border-red-600 px-3 py-2 text-sm text-red-700 dark:text-red-400" onClick={() => setConfirmFull(true)}>Full Return</button>}
      <button className={btn} onClick={onClose}>Close</button>
      {canPay && <button className={btnPrimary} disabled={busy || invalidAmount || !day} onClick={() => void recordPayment()}>{busy ? 'Saving...' : 'Record payment'}</button>}
    </>
  )

  return (
    <>
    <Modal title={p ? p.purchaseNumber : 'Purchase'} onClose={onClose} wide footer={footer}>
      <DataNotice fromCache={purchase.fromCache} cachedAt={purchase.cachedAt} />
      {!p ? (purchase.error ? <p role="alert" className="text-sm text-red-600">{purchase.error.message}</p> : <LoadingState />) : (
        <>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-sm text-neutral-500">
              <span className="text-xl font-bold capitalize text-neutral-900 dark:text-neutral-100">{p.vendorName ?? 'Vendor'}</span>
              <span>·</span><span>{new Date(p.purchaseDate).toLocaleDateString()}</span>
              <span className={`rounded-full px-2 py-0.5 text-xs ${p.status === 'CANCELLED' ? 'bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-100' : 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'}`}>{p.status}</span>
              <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_TONE[p.paymentStatus]}`}>{p.paymentStatus}</span>
              {p.returnStatus === 'PARTIAL' && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">Partially returned</span>}
              {p.returnStatus === 'FULL' && <span className={chip}>Fully returned</span>}
            </div>
            {p.vendorInvoiceNumber && <p className="text-sm text-neutral-500">Vendor invoice {p.vendorInvoiceNumber}</p>}
            {p.paymentTerms && <p className="text-sm text-neutral-500">Terms: {p.paymentTerms}</p>}
          </div>

          {ret.active ? <ReturnRowsPanel ret={ret} /> : (
            <div className="overflow-x-auto rounded-lg border border-neutral-300 dark:border-neutral-700">
              <table className="w-full whitespace-nowrap text-left text-xs">
                <thead className="text-neutral-500">
                  <tr className="[&>th]:px-2 [&>th]:py-1.5">
                    <th>SR#</th><th>Item</th>{showDescription && <th>Description</th>}{showPacking && <th>Packing</th>}<th>Batch #</th><th>Expiry</th>
                    <th className="text-right">Qty</th>{showBonus && <th className="text-right">Bonus</th>}{showReturn && <th className="text-right">Return</th>}
                    <th className="text-right">{p.cpTpEntry ? 'TP Rate' : `Rate (${p.rateBasis ?? 'TP'})`}</th>{p.cpTpEntry && <th className="text-right">CP Rate</th>}<th className="text-right">Gross Amount</th>{showDiscount && <th className="text-right">Disc %</th>}{showTax && <th className="text-right">Tax %</th>}<th className="text-right">Net Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((it, i) => (
                    // A line with a discount is highlighted.
                    <tr key={i} className={`border-t border-neutral-200 align-top dark:border-neutral-800 [&>td]:px-2 [&>td]:py-1 ${(it.discountPercent ?? 0) > 0 ? 'bg-amber-100/70 dark:bg-amber-400/15' : ''}`}>
                      <td className="text-neutral-500">{i + 1}</td><td className="font-medium">{it.productName ?? it.productId}</td>
                      {showDescription && <td className="text-neutral-500">{it.productDescription ?? ''}</td>}{showPacking && <td>{formatPacking(it.packing)}</td>}
                      <td className="text-neutral-500">{it.batchNumber}</td><td>{new Date(it.expiryDate).toLocaleDateString('en-GB')}</td>
                      <td className="text-right">{it.quantity}</td>{showBonus && <td className="text-right">{it.bonusQuantity || '—'}</td>}{showReturn && <td className="text-right">{returnedQty(it.batchId) || '—'}</td>}
                      <td className="text-right">{priceAmount(it.purchasePrice)}</td>{p.cpTpEntry && <td className="text-right">{priceAmount(roundPrice(it.purchasePrice * (1 - (it.discountPercent ?? 0) / 100)))}</td>}<td className="text-right">{moneyAmount(it.quantity * it.purchasePrice)}</td>
                      {showDiscount && <td className="text-right">{it.discountPercent ? it.discountPercent.toFixed(2) : '—'}</td>}{showTax && <td className="text-right">{it.taxPercent ? it.taxPercent : '—'}</td>}
                      <td className="text-right font-medium">{moneyAmount(it.lineTotal - returnedAmount(it.batchId))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {ret.active && <ReturnSummaryPanel ret={ret} />}

          <div className="ml-auto max-w-xs space-y-1 text-sm">
            <div className="flex justify-between"><span className="text-neutral-500">Subtotal</span><span>{moneyAmount(p.subtotal)}</span></div>
            <div className="flex justify-between"><span className="text-neutral-500">Discount</span><span>{signedWhole('-', p.discountTotal)}</span></div>
            <div className="flex justify-between"><span className="text-neutral-500">Tax</span><span>{signedWhole('+', p.taxTotal)}</span></div>
            <div className="flex justify-between border-t border-neutral-200 pt-1 font-semibold dark:border-neutral-800"><span>Grand total</span><span>{wholeAmount(p.grandTotal)}</span></div>
            {(p.returnedTotal ?? 0) > 0 && (
              <>
                <div className="flex justify-between"><span className="text-neutral-500">Returned</span><span>{signedWhole('-', p.returnedTotal ?? 0)}</span></div>
                <div className="flex justify-between font-semibold"><span>Net total</span><span>{moneyAmount(netTotal)}</span></div>
              </>
            )}
          </div>

          <div>
            <h3 className="mb-1 text-sm font-medium">Payments</h3>
            {rows.length === 0 ? <p className="text-sm text-neutral-500">No payments yet</p> : (
              <div className="overflow-x-auto rounded-lg border border-neutral-300 dark:border-neutral-700">
                <table className="w-full whitespace-nowrap text-left text-xs">
                  <thead className="text-neutral-500"><tr className="[&>th]:px-2 [&>th]:py-1.5"><th>Payment ID</th><th>Date</th><th>Amount</th><th>Method</th><th>Reference #</th><th>Recorded by</th></tr></thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id} className="border-t border-neutral-200 dark:border-neutral-800 [&>td]:px-2 [&>td]:py-1">
                        <td>{r.paymentNumber ?? <span className="text-neutral-500">—</span>}</td><td>{new Date(r.paymentDate).toLocaleDateString()}</td>
                        <td className="tabular-nums">{r.isRefund ? '-' : ''}{wholeAmount(r.amount)}</td><td>{paymentKind(r)}</td>
                        <td className="text-neutral-500">{r.reference ?? '—'}</td><td className="text-neutral-500">{r.recordedBy ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <ReturnsSection kind="purchase" docId={p.id} returns={returns} online={online} />

          {message && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{message}</p>}

          {!ret.active && p.status !== 'CANCELLED' && can(record, 'purchases:return') && (
            <div className="space-y-1.5 rounded-lg border border-neutral-300 bg-neutral-50 p-3 dark:border-neutral-700 dark:bg-neutral-900">
              <div className="flex justify-between text-sm"><span className="text-neutral-500">{differenceTotal > 0 ? 'Paid' : 'Total paid'}</span><span>{wholeAmount(p.amountPaid - differenceTotal)}</span></div>
              {differenceTotal > 0 && (
                <>
                  <div className="flex justify-between text-sm"><span className="text-neutral-500">Difference (written off)</span><span>{moneyAmount(differenceTotal)}</span></div>
                  <div className="flex justify-between text-sm"><span className="text-neutral-500">Total settled</span><span>{wholeAmount(p.amountPaid)}</span></div>
                </>
              )}
              <div className="flex justify-between text-sm font-bold"><span>Outstanding</span><span className="tabular-nums" data-testid="outstanding">{wholeAmount(outstanding)}</span></div>
              {outstanding <= 0.01 ? <p className="text-sm text-neutral-500">This purchase is fully paid.</p> : !canPay ? null : (
                <div className="space-y-1">
                  <label className="block text-xs">Record a payment
                    <span className="flex gap-2">
                      <input className={inputCls} type="number" min="0" step="1" value={amountText} onChange={(e) => setTyped({ outstanding, value: e.target.value })} />
                      <button type="button" className={btn} onClick={() => setTyped({ outstanding, value: String(Math.round(outstanding)) })}>Full amount</button>
                    </span>
                  </label>
                  {amount > outstanding + 0.5 && <p role="alert" className="text-xs text-red-600 dark:text-red-400">Amount cannot exceed the outstanding {wholeAmount(outstanding)}.</p>}
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <label className="block text-xs">Payment method *
                      <Select className={inputCls} value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
                        {METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                      </Select>
                    </label>
                    <label className="block text-xs">Date<input className={inputCls} type="date" max={today()} value={day} onChange={(e) => setDay(e.target.value)} /></label>
                    <label className="block text-xs">Reference # (optional)<input className={inputCls} value={reference} onChange={(e) => setReference(e.target.value)} /></label>
                  </div>
                </div>
              )}
            </div>
          )}
          {!online && <p className="text-xs text-neutral-500">You are offline. Payments, returns and changes are saved on this device and sent when you are back online; PDFs need a connection.</p>}
          {p.isEditable === false && p.lockReason && <p className="text-xs text-neutral-500">Not editable: {p.lockReason}</p>}
        </>
      )}
    </Modal>
    {confirmFull && p && (
      <FullReturnConfirm documentNumber={p.purchaseNumber} busy={busy} onCancel={() => setConfirmFull(false)} onConfirm={async () => { if (await submitReturn(ret.fullBody())) setConfirmFull(false) }} />
    )}
    </>
  )
}
