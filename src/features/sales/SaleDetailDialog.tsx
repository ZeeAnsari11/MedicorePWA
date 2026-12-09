import { useState } from 'react'
import { useAuth } from '@/auth/auth-store'
import { can, isAdmin } from '@/auth/permissions'
import { DataNotice } from '@/components/ui/DataNotice'
import { btn, btnPrimary, inputCls, Modal } from '@/components/ui/Modal'
import { LoadingState } from '@/components/ui/States'
import { useOnline } from '@/hooks/useOnline'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import { wholeAmount } from '@/lib/money'
import { PAYMENT_METHODS, netOf, paymentProblem, remainingOf, type OrderBooker, type PaymentMethod, type Sale, type SalePayment } from './api'
import { openPdf } from './openPdf'

const money = (n: number) => n.toFixed(2)
const today = () => new Date().toISOString().slice(0, 10)

/** Invoice detail: lines, totals, payments, record a payment, reassign the order booker, PDF. */
export function SaleDetailDialog({ saleId, onClose }: { saleId: string; onClose: () => void }) {
  const { record } = useAuth()
  const online = useOnline()
  const sale = useApiQuery<Sale>(`/sales/${saleId}`)
  const payments = useApiQuery<SalePayment[]>(`/sales/${saleId}/payments`)
  const s = sale.data
  const [pay, setPay] = useState<{ amount: string; method: PaymentMethod; date: string; reference: string } | null>(null)
  const [reassign, setReassign] = useState<{ bookerId: string; reason: string } | null>(null)
  const bookers = useApiQuery<OrderBooker[]>(reassign ? '/sales/order-bookers' : null, { branchId: s?.branchId })
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const outstanding = s ? remainingOf(s) : 0
  const pending = s?.status === 'PENDING'
  const canPay = !!s && !pending && can(record, 'sales:record_payment') && outstanding > 0.01

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setMessage(null)
    try {
      await fn()
      invalidateApi()
      return true
    } catch (e) {
      setMessage((e as Error).message)
      return false
    } finally {
      setBusy(false)
    }
  }

  const recordPayment = async () => {
    if (!s || !pay) return
    const amount = Number(pay.amount)
    const problem = paymentProblem(amount, outstanding)
    if (problem) return setMessage(problem)
    const cumulative = Math.round((s.amountPaid + amount) * 100) / 100
    const remainingAfter = outstanding - amount
    // The chosen day plus the current time of day (as the web app sends it).
    const when = new Date(`${pay.date}T00:00:00`)
    const now = new Date()
    when.setHours(now.getHours(), now.getMinutes(), now.getSeconds())
    const ok = await run(() => performWrite({
      label: `Payment ${money(amount)} · invoice ${s.invoiceNumber}`, type: 'sales.payment', entity: 'sales', replaySafe: false,
      request: { method: 'PATCH', path: `/sales/${s.id}/payment`, body: { paymentStatus: remainingAfter <= 0.01 ? 'PAID' : 'PARTIAL', amountPaid: cumulative, method: pay.method, paymentDate: when.toISOString(), reference: pay.reference.trim() || undefined } },
    }))
    if (ok) setPay(null)
  }

  return (
    <Modal title={s ? (pending ? `Order ${s.orderNumber}` : `Invoice ${s.invoiceNumber}`) : 'Sale'} onClose={onClose} wide footer={<>
      {s && !pending && <button className={btn} disabled={!online} onClick={() => void run(() => openPdf(`/sales/${s.id}/pdf`))}>Invoice PDF</button>}
      <button className={btn} onClick={onClose}>Close</button>
    </>}>
      <DataNotice fromCache={sale.fromCache} cachedAt={sale.cachedAt} />
      {!s ? (sale.error ? <p role="alert" className="text-sm text-red-600">{sale.error.message}</p> : <LoadingState />) : (
        <>
          <div className="text-sm">
            <p className="font-medium">{s.customerName ?? 'Walk-in'}</p>
            <p className="text-neutral-500">{[s.customerAddress, s.customerCity, s.customerTerritory].filter(Boolean).join(', ')}</p>
            <p className="text-neutral-500">{new Date(s.saleDate).toLocaleDateString()} · {s.paymentMethod} · Order booker {s.orderBookerName}</p>
            {pending && <p className="mt-1 rounded bg-amber-100 px-2 py-1 text-amber-900 dark:bg-amber-900/30 dark:text-amber-100">Pending order — it gets its invoice number when it is confirmed in Process Orders.</p>}
          </div>
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-neutral-500"><tr><th className="py-1">Product</th><th>Qty</th><th>Price</th><th className="text-right">Total</th></tr></thead>
            <tbody>
              {s.items.map((it, i) => (
                <tr key={i} className="border-t border-neutral-200 align-top dark:border-neutral-800">
                  <td className="py-1">{it.productName}<span className="block text-xs text-neutral-500">{it.batchAllocations.map((a) => `${a.batchNumber}×${a.quantity}`).join(', ')}{it.bonusQuantity ? ` · ${it.bonusQuantity} free` : ''}</span></td>
                  <td>{it.quantity}</td><td>{money(it.unitPrice)}{it.discountPercent ? ` −${it.discountPercent}%` : ''}</td><td className="text-right tabular-nums">{money(it.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <dl className="grid grid-cols-2 gap-x-4 text-sm">
            <dt>Subtotal</dt><dd className="text-right tabular-nums">{money(s.subtotal)}</dd>
            {s.discountTotal > 0 && <><dt>Discount</dt><dd className="text-right tabular-nums">−{money(s.discountTotal)}</dd></>}
            {s.taxTotal > 0 && <><dt>Tax</dt><dd className="text-right tabular-nums">{money(s.taxTotal)}</dd></>}
            <dt className="font-medium">Grand total</dt><dd className="text-right font-medium tabular-nums">{money(s.grandTotal)}</dd>
            {!!s.returnedTotal && <><dt>Returned</dt><dd className="text-right tabular-nums">−{money(s.returnedTotal)}</dd><dt>Net</dt><dd className="text-right tabular-nums">{money(netOf(s))}</dd></>}
            <dt>Paid</dt><dd className="text-right tabular-nums">{money(s.amountPaid)}</dd>
            <dt className="font-medium">Outstanding</dt><dd className="text-right font-medium tabular-nums" data-testid="outstanding">{money(outstanding)}</dd>
          </dl>

          <div>
            <h3 className="mb-1 text-sm font-medium">Payments</h3>
            {(payments.data ?? []).length === 0 ? <p className="text-sm text-neutral-500">No payments recorded.</p> : (
              <ul className="space-y-1 text-sm">
                {(payments.data ?? []).map((p) => (
                  <li key={p.id} className="flex justify-between gap-2 border-t border-neutral-200 py-1 dark:border-neutral-800">
                    <span>{new Date(p.paymentDate).toLocaleDateString()} · {p.isAdvance ? 'Advance' : p.isDifference ? 'Difference' : p.isRefund ? 'Refund' : (p.method ?? 'Payment')}{p.reference ? ` · ${p.reference}` : ''}</span>
                    <span className="tabular-nums">{p.isRefund ? '−' : ''}{money(p.amount)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {message && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{message}</p>}
          {pay ? (
            <div className="space-y-2 rounded-lg border border-neutral-300 p-3 dark:border-neutral-700">
              <h3 className="text-sm font-medium">Record payment</h3>
              <label className="block text-sm">Amount
                <input className={inputCls} type="number" step="0.01" min={0} value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} />
                {Number(pay.amount) > outstanding + 0.01 && <span role="alert" className="block text-xs text-red-600 dark:text-red-400">Amount cannot exceed the outstanding {wholeAmount(outstanding)}.</span>}
              </label>
              <button className={btn} onClick={() => setPay({ ...pay, amount: money(outstanding) })}>Full amount</button>
              <label className="block text-sm">Method
                <select className={inputCls} value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value as PaymentMethod })}>
                  {PAYMENT_METHODS.filter((m) => m.value !== 'CREDIT').map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
              </label>
              <label className="block text-sm">Date
                <input className={inputCls} type="date" max={today()} value={pay.date} onChange={(e) => setPay({ ...pay, date: e.target.value })} />
              </label>
              <label className="block text-sm">Reference
                <input className={inputCls} value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} />
              </label>
              <div className="flex gap-2">
                <button className={btnPrimary} disabled={busy || !online || !(Number(pay.amount) > 0) || Number(pay.amount) > outstanding + 0.01} onClick={() => void recordPayment()}>Save payment</button>
                <button className={btn} onClick={() => setPay(null)}>Cancel</button>
              </div>
            </div>
          ) : reassign ? (
            <div className="space-y-2 rounded-lg border border-neutral-300 p-3 dark:border-neutral-700">
              <h3 className="text-sm font-medium">Reassign Order Booker</h3>
              <label className="block text-sm">Order Booker
                <select className={inputCls} value={reassign.bookerId} onChange={(e) => setReassign({ ...reassign, bookerId: e.target.value })}>
                  <option value="">Select order booker</option>
                  {(bookers.data ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
              </label>
              <label className="block text-sm">Reason (optional)
                <input className={inputCls} maxLength={300} value={reassign.reason} onChange={(e) => setReassign({ ...reassign, reason: e.target.value })} />
              </label>
              <div className="flex gap-2">
                <button className={btnPrimary} disabled={busy || !online || !reassign.bookerId} onClick={async () => { if (await run(() => performWrite({ label: 'Reassign order booker', type: 'sales.booker', entity: 'sales', replaySafe: false, request: { method: 'PATCH', path: `/sales/${s.id}/order-booker`, body: { orderBookerId: reassign.bookerId, reason: reassign.reason.trim() || undefined } } }))) setReassign(null) }}>Save</button>
                <button className={btn} onClick={() => setReassign(null)}>Cancel</button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {canPay && <button className={btnPrimary} disabled={!online} onClick={() => setPay({ amount: '', method: 'CASH', date: today(), reference: '' })}>Record payment</button>}
              {isAdmin(record) && !pending && <button className={btn} disabled={!online} onClick={() => setReassign({ bookerId: '', reason: '' })}>Reassign Order Booker</button>}
              {!online && <span className="self-center text-xs text-neutral-500">Payments, PDFs and changes need a connection.</span>}
            </div>
          )}
        </>
      )}
    </Modal>
  )
}
