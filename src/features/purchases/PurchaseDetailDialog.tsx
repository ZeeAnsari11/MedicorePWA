import { useState } from 'react'
import { useNavigate } from 'react-router'
import { useAuth } from '@/auth/auth-store'
import { can } from '@/auth/permissions'
import { DataNotice } from '@/components/ui/DataNotice'
import { btn, btnPrimary, inputCls, Modal } from '@/components/ui/Modal'
import { LoadingState } from '@/components/ui/States'
import { useOnline } from '@/hooks/useOnline'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import type { PaymentMethod } from '../sales/api'
import { openPdf } from '../sales/openPdf'
import { wholeAmount } from '@/lib/money'
import { outstandingOf, paymentProblem, type Purchase, type PurchasePayment } from './api'

const money = (n: number) => n.toFixed(2)
const today = () => new Date().toISOString().slice(0, 10)
const METHODS: { value: PaymentMethod; label: string }[] = [{ value: 'CASH', label: 'Cash' }, { value: 'CARD', label: 'Card' }, { value: 'BANK_TRANSFER', label: 'Bank transfer' }]
const METHOD_LABEL: Record<string, string> = { CASH: 'Cash', CARD: 'Card', CREDIT: 'Credit', BANK_TRANSFER: 'Bank transfer' }

/** What a payment row is called (the web's wording). */
const paymentKind = (p: PurchasePayment) =>
  p.isRefund ? `Refund${p.method ? ` · ${METHOD_LABEL[p.method]}` : ''}` : p.isDifference ? 'Difference (Purchase Discount)' : p.isAdvance ? 'Paid from advance' : p.isInitial ? 'Paid at purchase' : p.method ? METHOD_LABEL[p.method] : '—'

/** Purchase detail: lines, totals, payment history, record a payment, PDF. Same rules and wording as the web app. */
export function PurchaseDetailDialog({ purchaseId, onClose }: { purchaseId: string; onClose: () => void }) {
  const { record } = useAuth()
  const online = useOnline()
  const nav = useNavigate()
  const purchase = useApiQuery<Purchase>(`/purchases/${purchaseId}`)
  const payments = useApiQuery<PurchasePayment[]>(`/purchases/${purchaseId}/payments`)
  const p = purchase.data
  const [pay, setPay] = useState<{ amount: string; method: PaymentMethod; date: string; reference: string } | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const outstanding = p ? outstandingOf(p) : 0
  const rows = payments.data ?? []
  const difference = Math.round(rows.filter((r) => r.isDifference).reduce((s, r) => s + r.amount, 0) * 100) / 100
  // Editable only while no payment or return exists; the server decides and says why when it is not.
  const canEdit = p?.isEditable === true && can(record, 'purchases:update')
  const canPay = !!p && p.status !== 'CANCELLED' && can(record, 'purchases:record_payment') && outstanding > 0.01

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
    if (!p || !pay) return
    const amount = Number(pay.amount)
    const problem = paymentProblem(amount, outstanding)
    if (problem) return setMessage(problem)
    // The chosen day plus the current time of day (as the web app sends it).
    const when = new Date(`${pay.date}T00:00:00`)
    const now = new Date()
    when.setHours(now.getHours(), now.getMinutes(), now.getSeconds())
    const ok = await run(() => performWrite({
      label: `Payment ${money(amount)} · ${p.purchaseNumber}`, type: 'purchases.payment', entity: 'purchases', replaySafe: false,
      request: { method: 'PATCH', path: `/purchases/${p.id}/payment`, body: { paymentStatus: p.paymentStatus, amountPaid: Math.round((p.amountPaid + amount) * 100) / 100, method: pay.method, paymentDate: when.toISOString(), reference: pay.reference.trim() || undefined } },
    }))
    if (ok) setPay(null)
  }

  const showBonus = !!p?.items.some((i) => (i.bonusQuantity ?? 0) > 0)
  const showDiscount = !!p?.items.some((i) => (i.discountPercent ?? 0) > 0)
  const showTax = !!p?.items.some((i) => (i.taxPercent ?? 0) > 0)

  return (
    <Modal title={p ? p.purchaseNumber : 'Purchase'} onClose={onClose} wide footer={<>
      {canEdit && p && <button className={btn} onClick={() => nav(`/purchases/${p.id}/edit`)}>Edit</button>}
      {p && <button className={btn} disabled={!online} onClick={() => void run(() => openPdf(`/purchases/${p.id}/pdf`))}>Purchase PDF</button>}
      <button className={btn} onClick={onClose}>Close</button>
    </>}>
      <DataNotice fromCache={purchase.fromCache} cachedAt={purchase.cachedAt} />
      {!p ? (purchase.error ? <p role="alert" className="text-sm text-red-600">{purchase.error.message}</p> : <LoadingState />) : (
        <>
          <div className="text-sm">
            <p className="font-medium">{p.vendorName ?? 'Vendor'}</p>
            <p className="text-neutral-500">{new Date(p.purchaseDate).toLocaleDateString()} · {p.status} · {p.paymentStatus}{p.returnStatus === 'PARTIAL' ? ' · Partially returned' : p.returnStatus === 'FULL' ? ' · Fully returned' : ''}</p>
            {p.vendorInvoiceNumber && <p className="text-neutral-500">Vendor invoice {p.vendorInvoiceNumber}</p>}
            {p.paymentTerms && <p className="text-neutral-500">Terms: {p.paymentTerms}</p>}
            {p.isEditable === false && p.lockReason && <p className="mt-1 text-xs text-neutral-500">{p.lockReason}</p>}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[34rem] text-left text-sm">
              <thead className="text-xs text-neutral-500"><tr>
                <th className="py-1">Item</th><th>Batch</th><th>Expiry</th><th className="text-right">Qty</th>
                {showBonus && <th className="text-right">Bonus</th>}
                <th className="text-right">Rate ({p.rateBasis ?? 'TP'})</th>
                {showDiscount && <th className="text-right">Disc %</th>}
                {showTax && <th className="text-right">Tax %</th>}
                <th className="text-right">Net</th>
              </tr></thead>
              <tbody>
                {p.items.map((it, i) => (
                  <tr key={i} className={`border-t border-neutral-200 align-top dark:border-neutral-800 ${(it.discountPercent ?? 0) > 0 ? 'bg-amber-100/70 dark:bg-amber-400/15' : ''}`}>
                    <td className="py-1">{it.productName ?? it.productId}{it.packing && <span className="block text-xs text-neutral-500">{it.packing}</span>}</td>
                    <td className="whitespace-nowrap">{it.batchNumber}</td>
                    <td className="whitespace-nowrap">{new Date(it.expiryDate).toLocaleDateString('en-GB')}</td>
                    <td className="text-right tabular-nums">{it.quantity}</td>
                    {showBonus && <td className="text-right tabular-nums">{it.bonusQuantity || '—'}</td>}
                    <td className="text-right tabular-nums">{money(it.purchasePrice)}</td>
                    {showDiscount && <td className="text-right tabular-nums">{it.discountPercent || '—'}</td>}
                    {showTax && <td className="text-right tabular-nums">{it.taxPercent || '—'}</td>}
                    <td className="text-right font-medium tabular-nums">{money(it.lineTotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <dl className="grid grid-cols-2 gap-x-4 text-sm">
            <dt>Subtotal</dt><dd className="text-right tabular-nums">{money(p.subtotal)}</dd>
            <dt>Discount</dt><dd className="text-right tabular-nums">−{money(p.discountTotal)}</dd>
            <dt>Tax</dt><dd className="text-right tabular-nums">+{money(p.taxTotal)}</dd>
            <dt className="font-medium">Grand total</dt><dd className="text-right font-medium tabular-nums">{money(p.grandTotal)}</dd>
            {!!p.returnedTotal && <><dt>Returned</dt><dd className="text-right tabular-nums">−{money(p.returnedTotal)}</dd><dt className="font-medium">Net total</dt><dd className="text-right font-medium tabular-nums">{money(p.grandTotal - p.returnedTotal)}</dd></>}
            {difference > 0 && <><dt>Difference (written off)</dt><dd className="text-right tabular-nums">{money(difference)}</dd></>}
            <dt>Paid</dt><dd className="text-right tabular-nums">{money(p.amountPaid)}</dd>
            <dt className="font-medium">Outstanding</dt><dd className="text-right font-medium tabular-nums" data-testid="outstanding">{money(outstanding)}</dd>
          </dl>
          {outstanding <= 0.01 && p.status !== 'CANCELLED' && <p className="text-sm text-neutral-500">This purchase is fully paid.</p>}

          <div>
            <h3 className="mb-1 text-sm font-medium">Payments</h3>
            {rows.length === 0 ? <p className="text-sm text-neutral-500">No payments yet</p> : (
              <ul className="space-y-1 text-sm">
                {rows.map((r) => (
                  <li key={r.id} className="flex justify-between gap-2 border-t border-neutral-200 py-1 dark:border-neutral-800">
                    <span>{r.paymentNumber ? `${r.paymentNumber} · ` : ''}{new Date(r.paymentDate).toLocaleDateString()} · {paymentKind(r)}{r.reference ? ` · ${r.reference}` : ''}</span>
                    <span className="tabular-nums">{r.isRefund ? '−' : ''}{money(r.amount)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {message && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{message}</p>}
          {pay ? (
            <div className="space-y-2 rounded-lg border border-neutral-300 p-3 dark:border-neutral-700">
              <h3 className="text-sm font-medium">Record a payment</h3>
              <label className="block text-sm">Amount
                <input className={inputCls} type="number" inputMode="decimal" step="0.01" min={0} value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} />
                {Number(pay.amount) > outstanding + 0.01 && <span role="alert" className="block text-xs text-red-600 dark:text-red-400">Amount cannot exceed the outstanding {wholeAmount(outstanding)}.</span>}
              </label>
              <button className={btn} onClick={() => setPay({ ...pay, amount: money(outstanding) })}>Full amount</button>
              <label className="block text-sm">Payment method
                <select className={inputCls} value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value as PaymentMethod })}>
                  {METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
              </label>
              <label className="block text-sm">Date
                <input className={inputCls} type="date" max={today()} value={pay.date} onChange={(e) => setPay({ ...pay, date: e.target.value })} />
              </label>
              <label className="block text-sm">Reference
                <input className={inputCls} value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} />
              </label>
              <div className="flex gap-2">
                <button className={btnPrimary} disabled={busy || !online || !(Number(pay.amount) > 0) || Number(pay.amount) > outstanding + 0.01 || !pay.date} onClick={() => void recordPayment()}>Save payment</button>
                <button className={btn} onClick={() => setPay(null)}>Cancel</button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {canPay && <button className={btnPrimary} disabled={!online} onClick={() => setPay({ amount: '', method: 'CASH', date: today(), reference: '' })}>Record payment</button>}
              {!online && <span className="self-center text-xs text-neutral-500">Payments and PDFs need a connection.</span>}
            </div>
          )}
        </>
      )}
    </Modal>
  )
}
