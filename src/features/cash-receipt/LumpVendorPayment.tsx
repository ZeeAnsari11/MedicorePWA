import { useEffect, useMemo, useState } from 'react'
import { ApiError } from '@/api/client'
import { moneyAmount, wholeAmount } from '@/lib/money'
import { btn, btnPrimary, cardCls, inputCls } from '@/components/ui/Modal'
import { SearchSelect } from '@/components/ui/SearchSelect'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import { uuidv7 } from '@/sync/ids'
import { lookupOf, RECEIPT_KIND, resultOf, todayIso, type CashReceiptResult, type LookupPurchase, type OutstandingParty, type PaymentResult, type PaymentTransaction } from './api'

const money = wholeAmount
const dayOf = (iso: string) => new Date(new Date(iso).getTime() + 5 * 3600_000).toISOString().slice(0, 10)

/** A bill as it stood before the saved payment: what was owed on it then. */
type RestoredBill = { id: string; invoiceNumber: string; saleDate: string; balance: number }
type Entry = { vendorId: string; vendorName: string; amount: number; reference: string; accountBalance: number; bills?: RestoredBill[] }
/** A saved lump-sum transaction open for editing. */
export type LumpEdit = { number: string; version: number; voucherNumber: string; date: string; entries: Entry[] }

type LumpTx = Pick<PaymentTransaction, 'transactionNumber' | 'version' | 'voucherNumber' | 'date'> & {
  lumpEntries?: Array<{ vendorId: string; vendorName: string; amount: number; reference?: string }>
  rows: Array<{ vendorId?: string; customerId?: string; vendorBalance?: number; customerBalance?: number; invoiceId: string; invoiceNumber: string; purchaseDate?: string; saleDate?: string; balance: number }>
}

/** The loaded (or just edited) transaction as the editor's state; accepts the raw API shape and the sheet's customer-named one. */
export function lumpEditOf(tx: LumpTx): LumpEdit {
  return {
    number: tx.transactionNumber, version: tx.version, voucherNumber: tx.voucherNumber, date: dayOf(tx.date),
    entries: (tx.lumpEntries ?? []).map((e) => {
      const mine = tx.rows.filter((r) => (r.vendorId ?? r.customerId) === e.vendorId)
      return {
        vendorId: e.vendorId, vendorName: e.vendorName, amount: e.amount, reference: e.reference ?? '',
        accountBalance: mine[0]?.vendorBalance ?? mine[0]?.customerBalance ?? 0,
        bills: mine.map((r) => ({ id: r.invoiceId, invoiceNumber: r.invoiceNumber, saleDate: r.purchaseDate ?? r.saleDate ?? tx.date, balance: r.balance })),
      }
    }),
  }
}

/** The vendor's open bills and how an amount is split across them, oldest created first (what the server does on save). */
function Breakdown({ vendorId, amount, branchId, restored }: { vendorId: string; amount: number; branchId: string | null; restored?: RestoredBill[] }) {
  const q = useApiQuery<LookupPurchase[]>(RECEIPT_KIND.purchase.lookup, { vendorId, ...(branchId ? { branchId } : {}) }, { branch: branchId })
  const open = useMemo(() => {
    const byId = new Map<string, RestoredBill>()
    for (const p of (q.data ?? []).map(lookupOf)) if (p.balance > 0.01) byId.set(p.id, { id: p.id, invoiceNumber: p.invoiceNumber, saleDate: p.saleDate, balance: p.balance })
    for (const b of restored ?? []) byId.set(b.id, b)
    return [...byId.values()].filter((b) => b.balance > 0.01).sort((a, b) => a.invoiceNumber.localeCompare(b.invoiceNumber, undefined, { numeric: true }))
  }, [q.data, restored])
  const owed = open.reduce((s, b) => s + b.balance, 0)
  let left = amount
  const preview = open.map((b) => { const applied = Math.max(0, Math.min(left, b.balance)); left -= applied; return { ...b, applied } })
  return (
    <div className="rounded-lg border border-neutral-300 dark:border-neutral-700">
      <table className="w-full text-sm">
        <thead className="text-left text-neutral-500"><tr><th className="p-2">P-Invoice#</th><th className="p-2 text-right">Balance</th><th className="p-2 text-right">This payment</th><th className="p-2 text-right">Left</th></tr></thead>
        <tbody>
          {preview.length === 0 ? <tr><td colSpan={4} className="p-3 text-center text-neutral-500">{q.loading ? 'Loading...' : 'No open bills for this vendor.'}</td></tr> : preview.map((b) => (
            <tr key={b.id} className="border-t border-neutral-200 dark:border-neutral-800">
              <td className="p-2">{b.invoiceNumber}</td><td className="p-2 text-right tabular-nums">{moneyAmount(b.balance)}</td>
              <td className="p-2 text-right tabular-nums">{b.applied > 0 ? moneyAmount(b.applied) : '-'}</td><td className="p-2 text-right tabular-nums">{moneyAmount(b.balance - b.applied)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {amount - owed > 0.005 && <p className="border-t border-neutral-200 p-2 text-sm text-neutral-500 dark:border-neutral-800">{money(amount - owed)} is more than the open bills and will be held as an advance with this vendor.</p>}
    </div>
  )
}

/**
 * Vendor Payments in lump-sum mode (Configurations > Vendor payment mode): add a vendor and one amount per row, as many vendors as
 * needed, then Save pays them all. Each amount is applied to that vendor's open bills, oldest first. Same layout as the web screen.
 */
export function LumpVendorPayment({ branchId, online, canCreate, canUpdate, needBranch, editing, onEdited, onExit, txInput, onTxInput, onLoad, onSaved, onQueued }: {
  branchId: string | null; online: boolean; canCreate: boolean; canUpdate: boolean; needBranch: boolean
  /** A saved lump-sum transaction loaded by number; Save then edits it in place. */
  editing: LumpEdit | null
  onEdited: (tx: LumpEdit) => void
  onExit: () => void
  txInput: string
  onTxInput: (v: string) => void
  onLoad: () => void
  onSaved: (r: CashReceiptResult) => void
  onQueued: () => void
}) {
  const [vendorId, setVendorId] = useState('')
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(todayIso())
  const [reference, setReference] = useState('')
  const [entries, setEntries] = useState<Entry[]>([])
  const [shown, setShown] = useState<string | null>(null)
  const [batchId, setBatchId] = useState(() => uuidv7())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const bq = branchId ? { branchId } : {}
  const vendors = useApiQuery<OutstandingParty[]>(RECEIPT_KIND.purchase.outstanding, bq, { branch: branchId })
  const bills = useApiQuery<LookupPurchase[]>(vendorId ? RECEIPT_KIND.purchase.lookup : null, { vendorId, ...bq }, { branch: branchId })

  // A transaction loaded for editing fills the list.
  useEffect(() => { if (editing) { setEntries(editing.entries); setDate(editing.date); setShown(null); setError(null) } }, [editing])

  const open = (bills.data ?? []).map(lookupOf).filter((b) => b.balance > 0.01)
  const owed = open.reduce((s, b) => s + b.balance, 0)
  const accountBalance = (bills.data ?? [])[0]?.vendorBalance ?? 0
  const amountNum = Number(amount) || 0
  const vendorName = (vendors.data ?? []).find((v) => v.id === vendorId)?.name ?? ''
  const options = (vendors.data ?? []).filter((v) => !entries.some((e) => e.vendorId === v.id)).map((v) => ({ value: v.id, label: v.name, hint: `${v.openInvoices} ${v.openInvoices === 1 ? 'invoice' : 'invoices'} · ${money(v.due)}` }))
  const total = entries.reduce((s, e) => s + e.amount, 0)

  const add = () => {
    setEntries((rows) => [...rows, { vendorId, vendorName, amount: amountNum, reference: reference.trim(), accountBalance }])
    setVendorId(''); setAmount(''); setReference(''); setError(null)
  }

  const submit = async () => {
    if (saving) return
    setSaving(true); setError(null)
    const body = entries.map((e) => ({ vendorId: e.vendorId, amount: e.amount, ...(e.reference ? { reference: e.reference } : {}) }))
    try {
      if (editing) {
        const r = await performWrite<PaymentTransaction>({
          label: `Edit ${editing.number}`, type: 'cash-receipt.update', entity: 'cash-receipts', replaySafe: false,
          request: { method: 'PATCH', path: `${RECEIPT_KIND.purchase.root}/by-number/${encodeURIComponent(editing.number)}/lump`, body: { expectedVersion: editing.version, date: new Date(date).toISOString(), entries: body } },
        })
        invalidateApi()
        if (r.status === 'done') onEdited(lumpEditOf(r.data as unknown as LumpTx))
      } else {
        const r = await performWrite<PaymentResult>({
          label: `Vendor Payments · ${entries.length} vendor${entries.length === 1 ? '' : 's'} · ${money(total)}`, type: 'cash-receipt.create', entity: 'cash-receipts', clientId: batchId, replaySafe: true,
          request: { method: 'POST', path: `${RECEIPT_KIND.purchase.root}/lump`, body: { batchId, date: new Date(date).toISOString(), method: 'CASH', entries: body } },
        })
        invalidateApi()
        if (r.status === 'done') onSaved(resultOf(r.data)); else onQueued()
        setEntries([]); setBatchId(uuidv7())
      }
    } catch (e) { setError(e instanceof ApiError ? e.message : (e as Error).message) }
    finally { setSaving(false) }
  }

  return (
    <div className="space-y-4">
      <div className={`${cardCls} space-y-3`}>
        {editing && (
          <p role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-teal-600 p-2 text-sm">
            <span>Editing <b>{editing.number}</b> ({editing.voucherNumber}, version {editing.version}). Change, add or remove vendors, then save the edits.</span>
            <button className={btn} onClick={() => { setEntries([]); onExit() }}>Exit editing</button>
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6 lg:items-end">
          <div>
            <label className="block text-sm font-medium">Transaction #</label>
            <div className="flex gap-1">
              <input className={`${inputCls} ${editing ? 'border-teal-600' : ''}`} aria-label="Transaction number" value={txInput} placeholder="PT-0001"
                onChange={(e) => { const v = e.target.value.toUpperCase(); onTxInput(v.startsWith('PT-') ? v : `PT-${v.replace(/^P?T-?/, '')}`) }}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onLoad() } }} />
              <button className={btn} disabled={txInput.trim() === 'PT-' || !online} onClick={onLoad}>Load</button>
            </div>
          </div>
          <div className="lg:col-span-1">
            <SearchSelect label="Vendor" value={vendorId} options={options} onChange={(id) => { setVendorId(id); setError(null) }} placeholder="Search vendor" disabled={needBranch} />
          </div>
          <div>
            <label className="block text-sm font-medium" htmlFor="lump-date">Date</label>
            <input id="lump-date" type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div>
            <label className="block text-sm font-medium" htmlFor="lump-amount">Amount</label>
            <div className="flex gap-1">
              <input id="lump-amount" inputMode="decimal" className={inputCls} value={amount} onChange={(e) => setAmount(e.target.value)} />
              <button className={btn} disabled={!vendorId || owed <= 0} onClick={() => setAmount(String(owed))}>Full</button>
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium" htmlFor="lump-ref">Reference</label>
            <input id="lump-ref" className={inputCls} value={reference} maxLength={100} onChange={(e) => setReference(e.target.value)} />
          </div>
          <button className={btnPrimary} disabled={!vendorId || amountNum <= 0 || owed <= 0} onClick={add}>Add</button>
        </div>
        <div className="grid grid-cols-3 gap-3 text-sm">
          <div><div className="text-neutral-500">Account Balance</div><div className="font-semibold tabular-nums">{vendorId ? money(accountBalance) : '-'}</div></div>
          <div><div className="text-neutral-500">Open bills total</div><div className="font-semibold tabular-nums">{vendorId ? money(owed) : '-'}</div></div>
          <div><div className="text-neutral-500">Balance</div><div className="font-semibold tabular-nums">{vendorId ? money(accountBalance - amountNum) : '-'}</div></div>
        </div>
        {vendorId && (
          <div className="space-y-2">
            <button className={btn} onClick={() => setShown(shown === 'form' ? null : 'form')}>{shown === 'form' ? 'Hide invoice breakdown' : 'View invoice breakdown'}</button>
            {shown === 'form' && <Breakdown vendorId={vendorId} amount={amountNum} branchId={branchId} />}
          </div>
        )}
      </div>

      {entries.length > 0 && (
        <ul className="space-y-2">
          {entries.map((e, i) => (
            <li key={e.vendorId} className={`${cardCls} space-y-2`}>
              <div className="flex items-start justify-between gap-2">
                <p className="font-medium">{i + 1}. {e.vendorName}</p>
                <div className="flex gap-1">
                  <button className={btn} onClick={() => setShown(shown === e.vendorId ? null : e.vendorId)}>{shown === e.vendorId ? 'Hide invoices' : 'View invoices'}</button>
                  <button className={btn} aria-label={`Remove ${e.vendorName}`} onClick={() => setEntries((rows) => rows.filter((r) => r.vendorId !== e.vendorId))}>Remove</button>
                </div>
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <div><div className="text-xs text-neutral-500">Vendor Bal.</div><div className="tabular-nums">{money(e.accountBalance)}</div></div>
                <div>
                  <label className="block text-xs text-neutral-500" htmlFor={`lump-amt-${e.vendorId}`}>Amount</label>
                  <input id={`lump-amt-${e.vendorId}`} inputMode="decimal" className={`${inputCls} w-28 text-right tabular-nums`} aria-label={`Amount for ${e.vendorName}`}
                    value={e.amount === 0 ? '' : String(e.amount)} onChange={(ev) => { const amt = Number(ev.target.value.replace(/[^0-9.]/g, '')) || 0; setEntries((rows) => rows.map((r) => (r.vendorId === e.vendorId ? { ...r, amount: amt } : r))) }} />
                </div>
                <div><div className="text-xs text-neutral-500">Final Bal.</div><div className="font-semibold tabular-nums">{money(e.accountBalance - e.amount)}</div></div>
                {e.reference && <div><div className="text-xs text-neutral-500">Reference</div><div>{e.reference}</div></div>}
              </div>
              {shown === e.vendorId && <Breakdown vendorId={e.vendorId} amount={e.amount} branchId={branchId} restored={e.bills} />}
            </li>
          ))}
        </ul>
      )}
      {entries.length > 0 && (
        <div className={`${cardCls} flex items-center justify-between text-sm`}>
          <span>Vendors: <b>{entries.length}</b></span>
          <span>Total: <b className="tabular-nums">Rs. {moneyAmount(total)}</b></span>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      <div className="flex justify-end">
        <button className={btnPrimary} onClick={() => void submit()} disabled={!(editing ? canUpdate && online : canCreate) || entries.length === 0 || entries.some((e) => e.amount <= 0) || saving}>
          {saving ? 'Saving...' : editing ? 'Save edits' : entries.length > 1 ? `Pay ${entries.length} vendors` : 'Save'}
        </button>
      </div>
    </div>
  )
}
