import { useEffect, useState } from 'react'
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
import { moneyAmount, wholeAmount } from '@/lib/money'
import { FullReturnConfirm, ReturnRowsPanel, ReturnsSection, ReturnSummaryPanel, type ReturnListItem } from '../returns/ReturnParts'
import { useReturnMode } from '../returns/return-mode'
import { netOf, paymentProblem, remainingOf, type OrderBooker, type PaymentMethod, type Sale, type SaleItem, type SalePayment } from './api'
import { openPdf } from './openPdf'
import { Select } from '@/components/ui/Select'
import { formatPacking } from '@/lib/packing'

const round2 = (n: number) => Math.round(n * 100) / 100
const today = () => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}` }
const signedWhole = (sign: '+' | '-', n: number) => (n > 0 ? `${sign}${moneyAmount(n)}` : moneyAmount(n))
const METHOD_LABELS: Record<PaymentMethod, string> = { CASH: 'Cash', CARD: 'Card', CREDIT: 'Credit', BANK_TRANSFER: 'Bank transfer' }
const STATUS_TONE = { PAID: 'bg-teal-100 text-teal-900 dark:bg-teal-900/40 dark:text-teal-100', PARTIAL: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100', UNPAID: 'bg-neutral-200 text-neutral-800 dark:bg-neutral-800 dark:text-neutral-200' }
const chip = 'rounded-full border border-neutral-300 px-2 py-0.5 text-xs dark:border-neutral-700'

/** The chosen day with the current time of day, so same-day payments sort and display sensibly (as the web sends it). */
const paymentDateTime = (day: string) => { const now = new Date(); const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d, now.getHours(), now.getMinutes(), now.getSeconds()).toISOString() }

function paymentLabel(p: SalePayment): string {
  if (p.isRefund) return `Refund${p.method ? ` · ${METHOD_LABELS[p.method]}` : ''}`
  if (p.isDifference) return `Difference (Sales Difference)${p.expenseId ? ` · Expense ${p.expenseNumber ?? ''}` : ''}`
  if (p.isAdvance) return 'Paid from advance'
  if (p.isInitial) return `Paid at sale${p.method ? ` · ${METHOD_LABELS[p.method]}` : ''}`
  return p.method ? METHOD_LABELS[p.method] : '—'
}

/** Invoice detail: lines, totals, payments, returns, record a payment, return items, reassign the order booker, PDF. `readOnly` = opened from a ledger. */
export function SaleDetailDialog({ saleId, onClose, readOnly = false }: { saleId: string; onClose: () => void; readOnly?: boolean }) {
  const { record } = useAuth()
  const online = useOnline()
  const sale = useApiQuery<Sale>(`/sales/${saleId}`)
  const payments = useApiQuery<SalePayment[]>(`/sales/${saleId}/payments`)
  const returnsQ = useApiQuery<ReturnListItem[]>(`/sales/${saleId}/returns`)
  const s = sale.data
  const returns = Array.isArray(returnsQ.data) ? returnsQ.data : []
  const payList = Array.isArray(payments.data) ? payments.data : []
  const admin = isAdmin(record)
  const nav = useNavigate()
  const [reassign, setReassign] = useState<{ bookerId: string; reason: string } | null>(null)
  const bookers = useApiQuery<OrderBooker[]>(reassign ? '/sales/order-bookers' : null, { branchId: s?.branchId })
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmFull, setConfirmFull] = useState(false)
  const ret = useReturnMode('sale', s, returns)

  const outstanding = s ? remainingOf(s) : 0
  const pending = s?.status === 'PENDING'
  const netTotal = s ? netOf(s) : 0
  // Written off at a cash receipt: counted in the paid total, but not money received.
  const differenceTotal = round2(payList.filter((p) => p.isDifference).reduce((t, p) => t + p.amount, 0))
  // Editable only while no payment or return exists; the server decides and says why when it is not.
  const canEdit = !!s && !readOnly && !pending && s.isEditable === true && can(record, 'sales:edit_return') && (admin || s.orderBookerId === record?.userId)
  const canReturn = !!s && !readOnly && !pending && s.returnStatus !== 'FULL' && can(record, 'sales:edit_return')
  const canRecord = !!s && admin && !readOnly && !pending && can(record, 'sales:record_payment') && outstanding > 0.01

  // What the user typed, tied to the balance it was typed against: once a payment or return changes the outstanding,
  // the box follows the new balance again instead of keeping a stale amount.
  const [typed, setTyped] = useState<{ outstanding: number; value: string } | null>(null)
  const amountText = typed?.outstanding === outstanding ? typed.value : String(Math.round(outstanding))
  const amount = Number(amountText)
  const [method, setMethod] = useState<PaymentMethod>('CASH')
  const [day, setDay] = useState(today())
  const [reference, setReference] = useState('')
  useEffect(() => { if (s?.paymentMethod) setMethod(s.paymentMethod) }, [s?.paymentMethod])
  const invalidAmount = !(amount > 0) || amount > outstanding + 0.5

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setMessage(null)
    try { await fn(); invalidateApi(); return true } catch (e) { setMessage((e as Error).message); return false } finally { setBusy(false) }
  }

  const recordPayment = async () => {
    if (!s) return
    const problem = paymentProblem(amount, outstanding)
    if (problem) return setMessage(problem)
    const cumulative = round2(s.amountPaid + amount)
    const ok = await run(() => performWrite({
      label: `Payment ${amount.toFixed(2)} · invoice ${s.invoiceNumber}`, type: 'sales.payment', entity: 'sales',
      request: { method: 'PATCH', path: `/sales/${s.id}/payment`, body: { paymentStatus: outstanding - amount <= 0.01 ? 'PAID' : 'PARTIAL', amountPaid: cumulative, method, paymentDate: paymentDateTime(day), reference: reference.trim() || undefined } },
    }))
    if (ok) { setTyped(null); setReference(''); setDay(today()) }
  }

  const submitReturn = (body: unknown) => run(() => performWrite({
    label: `Sale return · invoice ${s?.invoiceNumber ?? ''}`, type: 'returns.sale', entity: 'returns',
    request: { method: 'POST', path: `/sales/${saleId}/returns`, body },
  }))

  const items: SaleItem[] = s?.items ?? []
  const returnedQty = (batchIds: string[], free = false) => returns.reduce((sum, r) => sum + r.items.reduce((t, i) => t + (free ? (i.bonusAllocations ?? []) : (i.batchAllocations ?? [])).filter((a) => batchIds.includes(a.batchId)).reduce((u, a) => u + a.quantity, 0), 0), 0)
  // Value that came back on a line (revenue + tax of the returned paid units; returned bonus units are worth nothing).
  const returnedAmount = (item: SaleItem) => {
    const ids = item.batchAllocations.map((a) => a.batchId)
    return returns.reduce((sum, r) => sum + r.items.reduce((t, i) => t + (i.batchAllocations ?? []).filter((a) => ids.includes(a.batchId)).reduce((u, a) => u + (a.total ?? 0), 0), 0), 0)
  }
  const returnedText = (item: SaleItem) => {
    const ids = [...item.batchAllocations, ...(item.bonusAllocations ?? [])].map((a) => a.batchId)
    const paid = returnedQty(ids); const free = returnedQty(ids, true)
    return paid || free ? `${paid}${free ? ` (+${free} bonus)` : ''}` : ''
  }
  // Optional columns appear only when some line has something to show in them.
  const showBonus = items.some((i) => (i.bonusQuantity ?? 0) > 0)
  const showReturn = items.some((i) => returnedText(i) !== '')
  const showDiscount = items.some((i) => (i.discountPercent ?? 0) > 0)
  const showTax = items.some((i) => (i.taxPercent ?? 0) > 0)
  const showDescription = items.some((i) => !!i.productDescription)
  const showPacking = items.some((i) => !!i.packing)
  const flagged = (i: SaleItem) => (i.discountPercent ?? 0) > 0 || (i.bonusQuantity ?? 0) > 0 || !!i.priceFlagged

  const footer = ret.active ? (
    <>
      <button className={btn} disabled={busy} onClick={ret.cancel}>Cancel</button>
      <button className={btnPrimary} disabled={busy || !ret.canConfirm} onClick={async () => { if (await submitReturn(ret.confirmBody())) ret.finish() }}>{busy ? 'Saving...' : 'Confirm return'}</button>
    </>
  ) : (
    <>
      {s && !pending && <button className={btn} disabled={!online || busy} onClick={() => void run(() => openPdf(`/sales/${s.id}/pdf`))}>Sale Invoice</button>}
      {canEdit && s && <button className={btn} onClick={() => nav(`/sales/${s.id}/edit`)}>Edit</button>}
      {canReturn && <button className={btn} onClick={ret.start}>Return items</button>}
      {canReturn && ret.canFullReturn && <button className="rounded-lg border border-red-600 px-3 py-2 text-sm text-red-700 dark:text-red-400" onClick={() => setConfirmFull(true)}>Full Return</button>}
      <button className={btn} onClick={onClose}>Close</button>
      {canRecord && <button className={btnPrimary} disabled={busy || invalidAmount || !day} onClick={() => void recordPayment()}>{busy ? 'Saving...' : 'Record payment'}</button>}
    </>
  )

  return (
    <>
    <Modal title={s ? (pending ? `Order ${s.orderNumber}` : s.invoiceNumber) : 'Sale'} onClose={onClose} wide footer={footer}>
      <DataNotice fromCache={sale.fromCache} cachedAt={sale.cachedAt} />
      {!s ? (sale.error ? <p role="alert" className="text-sm text-red-600">{sale.error.message}</p> : <LoadingState />) : (
        <>
          {readOnly && <p className="text-sm text-neutral-500">Opened from the ledger. View only: nothing can be changed here.</p>}
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-sm text-neutral-500">
              <span className="text-xl font-bold capitalize text-neutral-900 dark:text-neutral-100">{s.customerName ?? 'Walk-in customer'}</span>
              <span>·</span><span>{new Date(s.saleDate).toLocaleDateString()}</span>
              <span className={chip}>{s.paymentMethod}</span>
              <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_TONE[s.paymentStatus]}`}>{s.paymentStatus}</span>
              {(s.advanceApplied ?? 0) > 0 && <span className={chip}>Paid from advance</span>}
              {s.returnStatus === 'PARTIAL' && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">Partially returned</span>}
              {s.returnStatus === 'FULL' && <span className={chip}>Fully returned</span>}
              {items.some((i) => i.fromChallan) && <span className={chip} title="Has delivery challan items">DC</span>}
            </div>
            {(s.customerAddress || s.customerCity || s.customerTerritory) && (
              <p className="flex flex-wrap gap-x-4 text-sm font-bold capitalize" data-testid="customer-location">
                {s.customerAddress && <span><span className="text-neutral-500">Address:</span> {s.customerAddress}</span>}
                {s.customerCity && <span><span className="text-neutral-500">City:</span> {s.customerCity}</span>}
                {s.customerTerritory && <span><span className="text-neutral-500">Territory:</span> {s.customerTerritory}</span>}
              </p>
            )}
            {(s.customerPhone || s.customerLicenseNumber || s.customerLicenseExpiry) && (
              <p className="flex flex-wrap gap-x-4 text-sm text-neutral-500" data-testid="customer-license">
                {s.customerPhone && <span>Phone: <span className="text-neutral-900 dark:text-neutral-100">{s.customerPhone}</span></span>}
                {s.customerLicenseNumber && <span>License #: <span className="text-neutral-900 dark:text-neutral-100">{s.customerLicenseNumber}</span></span>}
                {s.customerLicenseExpiry && <span>License Exp: <span className="text-neutral-900 dark:text-neutral-100">{new Date(s.customerLicenseExpiry).toLocaleDateString('en-GB')}</span></span>}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span><span className="text-neutral-500">Order Booker:</span> <span className="font-medium">{s.orderBookerName ?? '—'}</span></span>
              {admin && !reassign && !readOnly && !pending && <button className="rounded px-2 text-xs underline" onClick={() => setReassign({ bookerId: '', reason: '' })}>Reassign</button>}
            </div>
            {pending && <p className="mt-1 rounded bg-amber-100 px-2 py-1 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-100">Pending order — it gets its invoice number when it is confirmed in Process Orders.</p>}
          </div>

          {admin && reassign && (
            <div className="space-y-2 rounded-lg border border-neutral-300 p-3 dark:border-neutral-700">
              <label className="block text-xs text-neutral-500">New Order Booker
                <Select className={inputCls} aria-label="New Order Booker" value={reassign.bookerId} onChange={(e) => setReassign({ ...reassign, bookerId: e.target.value })}>
                  <option value="">Select Order Booker</option>
                  {(bookers.data ?? []).filter((o) => o.id !== s.orderBookerId).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </Select>
              </label>
              <label className="block text-xs text-neutral-500">Reason (optional)
                <input className={inputCls} maxLength={300} value={reassign.reason} onChange={(e) => setReassign({ ...reassign, reason: e.target.value })} />
              </label>
              <div className="flex gap-2">
                <button className={btnPrimary} disabled={busy || !reassign.bookerId} onClick={async () => { if (await run(() => performWrite({ label: 'Reassign order booker', type: 'sales.booker', entity: 'sales', request: { method: 'PATCH', path: `/sales/${s.id}/order-booker`, body: { orderBookerId: reassign.bookerId, reason: reassign.reason.trim() || undefined } } }))) setReassign(null) }}>{busy ? 'Saving...' : 'Reassign'}</button>
                <button className={btn} onClick={() => setReassign(null)}>Cancel</button>
              </div>
            </div>
          )}

          {ret.active ? <ReturnRowsPanel ret={ret} /> : (
            <div className="overflow-x-auto rounded-lg border border-neutral-300 dark:border-neutral-700">
              <table className="w-full whitespace-nowrap text-left text-xs">
                <thead className="text-neutral-500">
                  <tr className="[&>th]:px-2 [&>th]:py-1.5">
                    <th>SR#</th><th>Item</th>{showDescription && <th>Description</th>}{showPacking && <th>Packing</th>}<th>Batch #</th><th>Expiry</th>
                    <th className="text-right">Qty</th>{showBonus && <th className="text-right">Bonus</th>}{showReturn && <th className="text-right">Return</th>}
                    <th className="text-right">Rate</th><th className="text-right">Gross Amount</th>{showDiscount && <th className="text-right">Disc %</th>}{showTax && <th className="text-right">Tax %</th>}<th className="text-right">Net Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((it, i) => (
                    // A line with a discount, a bonus or an unusual price is highlighted.
                    <tr key={i} className={`border-t border-neutral-200 align-top dark:border-neutral-800 [&>td]:px-2 [&>td]:py-1 ${it.outOfStock ? 'bg-red-100 font-semibold text-red-700 dark:bg-red-500/15 dark:text-red-300' : flagged(it) ? 'bg-amber-100/70 dark:bg-amber-900/20' : ''}`}>
                      <td className="text-neutral-500">{i + 1}</td>
                      <td className="font-medium">{it.productName}{it.fromChallan && <span className={`${chip} ml-2`} title="From a delivery challan">DC</span>}</td>
                      {showDescription && <td className="text-neutral-500">{it.productDescription ?? ''}</td>}{showPacking && <td>{formatPacking(it.packing)}</td>}
                      <td className="text-neutral-500">{it.batchAllocations.map((a) => (it.batchAllocations.length > 1 ? `${a.batchNumber} (${a.quantity})` : a.batchNumber)).join(', ')}</td>
                      <td>{[...new Set(it.batchAllocations.map((a) => new Date(a.expiryDate).toLocaleDateString('en-GB')))].join(', ')}</td>
                      <td className="text-right">{it.quantity}</td>{showBonus && <td className="text-right">{it.bonusQuantity || '—'}</td>}{showReturn && <td className="text-right">{returnedText(it) || '—'}</td>}
                      <td className="text-right">{moneyAmount(it.unitPrice)}</td><td className="text-right">{moneyAmount(it.quantity * it.unitPrice)}</td>
                      {showDiscount && <td className="text-right">{it.discountPercent ? it.discountPercent : '—'}</td>}{showTax && <td className="text-right">{it.taxPercent ? it.taxPercent : '—'}</td>}
                      <td className="text-right font-medium">{moneyAmount(it.lineTotal - returnedAmount(it))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {ret.active && <ReturnSummaryPanel ret={ret} />}

          <div className="ml-auto max-w-xs space-y-1 text-sm">
            <div className="flex justify-between"><span className="text-neutral-500">Subtotal</span><span>{moneyAmount(s.subtotal)}</span></div>
            <div className="flex justify-between"><span className="text-neutral-500">Discount</span><span>{signedWhole('-', s.discountTotal)}</span></div>
            <div className="flex justify-between"><span className="text-neutral-500">Tax</span><span>{signedWhole('+', s.taxTotal)}</span></div>
            <div className="flex justify-between border-t border-neutral-200 pt-1 font-semibold dark:border-neutral-800"><span>Grand total</span><span>{wholeAmount(s.grandTotal)}</span></div>
            {(s.returnedTotal ?? 0) > 0 && (
              <>
                <div className="flex justify-between"><span className="text-neutral-500">Returned</span><span>{signedWhole('-', s.returnedTotal ?? 0)}</span></div>
                <div className="flex justify-between font-semibold"><span>Net total</span><span>{moneyAmount(netTotal)}</span></div>
              </>
            )}
            {s.customerOutstandingBalance !== undefined && (
              <>
                <div className="flex justify-between border-t border-neutral-200 pt-1 dark:border-neutral-800"><span className="text-neutral-500">Previous balance</span><span>{wholeAmount(s.customerPreviousBalance ?? 0)}</span></div>
                <div className="flex justify-between font-bold"><span>Accumulative balance</span><span>{wholeAmount(s.customerOutstandingBalance)}</span></div>
              </>
            )}
            {s.customerAdvanceBalance !== undefined && <div className="flex justify-between border-t border-neutral-200 pt-1 font-bold dark:border-neutral-800"><span>Remaining advance</span><span>{moneyAmount(s.customerAdvanceBalance)}</span></div>}
          </div>

          {s.notes && <p className="text-sm"><span className="text-neutral-500">Remarks:</span> {s.notes}</p>}

          <div>
            <h3 className="mb-1 text-sm font-medium">Payments{payList.length > 0 && <span className="font-normal text-neutral-500"> · {payList.length} {payList.length === 1 ? 'payment' : 'payments'}</span>}</h3>
            {payList.length === 0 ? <p className="text-sm text-neutral-500">No payments yet</p> : (
              <div className="overflow-x-auto rounded-lg border border-neutral-300 dark:border-neutral-700">
                <table className="w-full whitespace-nowrap text-left text-xs">
                  <thead className="text-neutral-500"><tr className="[&>th]:px-2 [&>th]:py-1.5"><th>Payment ID</th><th>Date</th><th>Amount</th><th>Method</th><th>Reference #</th><th>Recorded by</th></tr></thead>
                  <tbody>
                    {payList.map((p) => (
                      <tr key={p.id} className="border-t border-neutral-200 dark:border-neutral-800 [&>td]:px-2 [&>td]:py-1">
                        <td>{p.paymentNumber ?? <span className="text-neutral-500">—</span>}</td>
                        <td>{new Date(p.paymentDate).toLocaleDateString()}</td>
                        <td className="tabular-nums">{p.isRefund ? '-' : ''}{wholeAmount(p.amount)}</td>
                        <td>{paymentLabel(p)}</td>
                        <td className="text-neutral-500">{p.reference ?? '—'}</td>
                        <td className="text-neutral-500">{p.recordedBy ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <ReturnsSection kind="sale" docId={s.id} returns={returns} online={online} />

          {message && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{message}</p>}

          {!ret.active && can(record, 'sales:edit_return') && (
            <div className="space-y-1.5 rounded-lg border border-neutral-300 bg-neutral-50 p-3 dark:border-neutral-700 dark:bg-neutral-900">
              <div className="flex justify-between text-sm"><span className="text-neutral-500">{differenceTotal > 0 ? 'Received' : 'Total paid'}</span><span>{wholeAmount(s.amountPaid - differenceTotal)}</span></div>
              {differenceTotal > 0 && (
                <>
                  <div className="flex justify-between text-sm"><span className="text-neutral-500">Difference (written off)</span><span>{moneyAmount(differenceTotal)}</span></div>
                  <div className="flex justify-between text-sm"><span className="text-neutral-500">Total settled</span><span>{wholeAmount(s.amountPaid)}</span></div>
                </>
              )}
              <div className="flex justify-between text-sm font-bold"><span>Balance due</span><span className="tabular-nums" data-testid="outstanding">{wholeAmount(outstanding)}</span></div>
              {outstanding <= 0.01 ? <p className="text-sm text-neutral-500">This invoice is fully paid.</p> : !canRecord ? null : (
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
                        <option value="CASH">Cash</option><option value="CARD">Card</option><option value="BANK_TRANSFER">Bank transfer</option>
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
          {s.isEditable === false && s.lockReason && !readOnly && <p className="text-xs text-neutral-500">Not editable: {s.lockReason}</p>}
        </>
      )}
    </Modal>
    {confirmFull && s && (
      <FullReturnConfirm documentNumber={s.invoiceNumber} busy={busy} onCancel={() => setConfirmFull(false)} onConfirm={async () => { if (await submitReturn(ret.fullBody())) setConfirmFull(false) }} />
    )}
    </>
  )
}
