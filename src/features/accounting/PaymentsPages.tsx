import { wholeAmount } from '@/lib/money'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { ApiError } from '@/api/client'
import { useDialogDraft } from '@/lib/form-draft'
import { DraftNotice } from '@/components/ui/DraftNotice'
import { useAuth } from '@/auth/auth-store'
import { can } from '@/auth/permissions'
import { FilterPanel, FilterToggle } from '@/components/ui/FilterPanel'
import { DataNotice } from '@/components/ui/DataNotice'
import { btn, btnDanger, btnPrimary, cardCls, inputCls, Modal } from '@/components/ui/Modal'
import { SearchSelect } from '@/components/ui/SearchSelect'
import { ReportButton } from '@/components/ui/ReportButton'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States'
import { useOnline } from '@/hooks/useOnline'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import type { CustomerRow } from '../customers/api'
import type { Purchase } from '../purchases/api'
import { PAYMENT_METHODS, type PaymentMethod, type Sale } from '../sales/api'
import { useBranchChoice, useBranchScope } from '../shared/branch'
import type { Vendor } from '../vendors/VendorsPage'
import { advanceLabel, descriptionOf, inDateRange, paymentAccountId, totalsOf, type Account, type OpenInvoice, type PartyType, type Payment } from './payments-api'
import { Select } from '@/components/ui/Select'

const money = wholeAmount
const todayIso = () => new Date().toISOString().slice(0, 10)

export const SaleReceiptsPage = () => <PartyPayments partyType="CUSTOMER" />
export const VendorPaymentsPage = () => <PartyPayments partyType="VENDOR" />

const receiptLink = (p: Payment) =>
  p.receipt?.transactionNumber ? `/sales/cash-receipt?transaction=${encodeURIComponent(p.receipt.transactionNumber)}&readonly=1${p.allocations[0] ? `&invoice=${p.allocations[0].invoiceId}` : ''}` : null

/** Sale Receipts (money in from customers) and Payments (money out to vendors) share this view; each has its own 1, 2, 3 ... ids. */
function PartyPayments({ partyType }: { partyType: PartyType }) {
  const { record } = useAuth()
  const nav = useNavigate()
  const scope = useBranchScope()
  const [params, setParams] = useSearchParams()
  const isReceipts = partyType === 'CUSTOMER'
  const noun = isReceipts ? 'receipt' : 'payment'
  const [range, setRange] = useState({ from: '', to: '' })
  const [search, setSearch] = useState('')
  const [showVoided, setShowVoided] = useState(true)
  const [detail, setDetail] = useState<Payment | null>(null)
  const [recording, setRecording] = useState(false)
  const [voidTarget, setVoidTarget] = useState<Payment | null>(null)
  const q = useApiQuery<Payment[]>('/accounting/payments', { partyType })
  const all = q.data ?? []

  // Opened from a link elsewhere (?open=<paymentId>), e.g. a ledger row.
  const openId = params.get('open')
  const linked = useApiQuery<Payment>(openId ? `/accounting/payments/${openId}` : null)
  useEffect(() => {
    if (!linked.data) return
    if (linked.data.partyType !== partyType) { nav(`/accounting/${linked.data.partyType === 'CUSTOMER' ? 'receipts' : 'payments'}?open=${linked.data.id}`, { replace: true }); return }
    setDetail(linked.data)
    setParams({}, { replace: true })
  }, [linked.data, partyType]) // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => {
    const t = search.trim().toLowerCase()
    return all.filter((p) => inDateRange(p.paymentDate, range.from, range.to) && (showVoided || !p.deletedAt) && (!t || [p.paymentNumber, p.partyName, p.method, p.accountName, p.displayReference, descriptionOf(p), ...p.allocations.map((a) => a.invoiceNumber)].some((v) => (v ?? '').toLowerCase().includes(t))))
  }, [all, range, search, showVoided])
  const totals = useMemo(() => totalsOf(rows), [rows])
  void scope

  const stats: [string, string, string?][] = [
    [isReceipts ? 'Receipts' : 'Payments', String(totals.count)],
    [isReceipts ? 'Total received' : 'Total paid', money(totals.amount)],
    [isReceipts ? 'Applied to invoices' : 'Applied to bills', money(totals.amount - totals.unapplied)],
    [isReceipts ? 'Advance held' : 'Prepaid to vendors', money(totals.unapplied), 'Not yet applied to an invoice'],
    ...(isReceipts ? ([['Written off', money(totals.difference), 'Sales difference']] as [string, string, string][]) : []),
  ]

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">{isReceipts ? 'Sale Receipts' : 'Payments'}</h1>
          <p className="text-sm text-neutral-500">{isReceipts ? 'Money received from customers against invoices, with allocations and advances.' : 'Money paid to vendors against purchases, with allocations and advances.'}</p>
        </div>
        <FilterToggle />
      </div>
      <div className="flex gap-2">
        <div className="flex flex-1 flex-wrap gap-2 [&>*]:flex-1">
          <ReportButton title={isReceipts ? 'Sale Receipts' : 'Payments'} subtitle={range.from || range.to ? `${range.from || 'start'} to ${range.to || 'today'}` : 'All dates'} totalColumns={['Amount', 'Advance/Unallocated']}
            summary={[[isReceipts ? 'Receipts' : 'Payments', totals.count], [isReceipts ? 'Total received' : 'Total paid', wholeAmount(totals.amount)], [isReceipts ? 'Applied to invoices' : 'Applied to bills', wholeAmount(totals.amount - totals.unapplied)], [isReceipts ? 'Advance held' : 'Prepaid to vendors', wholeAmount(totals.unapplied)], ...(isReceipts ? ([['Written off', wholeAmount(totals.difference)]] as [string, string][]) : [])]}
            rows={rows.map((p) => ({ [isReceipts ? 'Receipt ID' : 'Payment ID']: p.paymentNumber ?? '', Date: new Date(p.paymentDate).toLocaleDateString('en-CA'), [isReceipts ? 'Customer' : 'Vendor']: p.partyName ?? '', Amount: wholeAmount(p.amount), Method: p.method, Account: p.accountName ?? '', 'Invoice(s)': p.allocations.map((a) => a.invoiceNumber ?? '').filter(Boolean).join(', '), Reference: p.displayReference ?? '', 'Advance/Unallocated': wholeAmount(p.unallocatedAmount ?? 0), Notes: p.notes ?? '', Status: p.deletedAt ? 'Voided' : 'Active' }))} />
          {can(record, 'acc_payments:create') && <button className={btnPrimary} onClick={() => setRecording(true)}>{isReceipts ? 'Record Receipt' : 'Record Payment'}</button>}
        </div>
      </div>
      <FilterPanel activeCount={(range.from || range.to ? 1 : 0)}>
      <div className="grid grid-cols-2 gap-2">
        <input className={`${inputCls} col-span-2`} type="search" aria-label={`Search ${noun}s`} placeholder={`Search ${noun}s...`} value={search} onChange={(e) => setSearch(e.target.value)} />
        <input className={inputCls} type="date" aria-label="From date" value={range.from} max={range.to || undefined} onChange={(e) => setRange({ from: e.target.value, to: range.to && e.target.value > range.to ? e.target.value : range.to })} />
        <input className={inputCls} type="date" aria-label="To date" value={range.to} min={range.from || undefined} onChange={(e) => setRange({ ...range, to: e.target.value })} />
        <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={showVoided} onChange={(e) => setShowVoided(e.target.checked)} /> Show voided</label>
      </div>
      </FilterPanel>
      <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />
      {q.error && !q.data ? <ErrorState title={`Failed to load ${isReceipts ? 'sale receipts' : 'payments'}`} detail={q.error.message} onRetry={() => void q.refresh()} />
        : q.loading && !q.data ? <LoadingState />
        : (
          <>
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {stats.map(([k, v, hint]) => <div key={k} className={cardCls}><dt className="text-xs uppercase tracking-wide text-neutral-500">{k}</dt><dd className="text-xl font-semibold tabular-nums">{v}</dd>{hint && <p className="text-xs text-neutral-500">{hint}</p>}</div>)}
            </dl>
            <p className="text-xs text-neutral-500">Voided entries are not counted.{range.from || range.to ? ' Totals follow the dates above.' : ''}</p>
            <ul className="space-y-2">
              {rows.map((p) => {
                const link = !isReceipts ? receiptLink(p) : null
                return (
                  <li key={p.id} className={`${cardCls} ${p.deletedAt ? 'opacity-60' : ''}`}>
                    <button className="block w-full text-left" onClick={() => setDetail(p)}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[15px] font-semibold">{p.paymentNumber ?? ''} <span className="font-normal">{p.partyName}</span>{p.deletedAt && <span className="ml-2 rounded-full bg-neutral-200 px-2 py-0.5 text-xs dark:bg-neutral-800">Voided</span>}</p>
                          <p className="text-neutral-500">{new Date(p.paymentDate).toLocaleDateString()} · {p.method}{p.accountName ? ` · ${p.accountName}` : ''}</p>
                          {p.allocations.length > 0 && <p className="text-neutral-500">Invoice(s): {p.allocations.map((a) => a.invoiceNumber ?? a.invoiceId).join(', ')}</p>}
                          {p.displayReference && <p className="text-neutral-500">Ref {p.displayReference}</p>}
                          {descriptionOf(p) && <p className="text-neutral-600 dark:text-neutral-400">{descriptionOf(p)}</p>}
                        </div>
                        <div className="shrink-0 text-right"><b className="tabular-nums">{money(p.amount)}</b>{p.unallocatedAmount > 0.01 && <p className="text-xs text-neutral-500">Advance {money(p.unallocatedAmount)}</p>}</div>
                      </div>
                    </button>
                    {link && <Link className="mt-1 inline-block text-sm text-teal-700 hover:underline dark:text-teal-300" to={link}>Open bulk receipt</Link>}
                    {can(record, 'acc_payments:void') && !p.deletedAt && <div className="mt-2"><button className={btn} onClick={() => setVoidTarget(p)}>Void</button></div>}
                  </li>
                )
              })}
              {rows.length === 0 && <EmptyState title={`No ${noun}s found`} />}
            </ul>
          </>
        )}
      {detail && <PaymentDetail payment={detail} onClose={() => setDetail(null)} />}
      {recording && <RecordPayment partyType={partyType} defaultBranchId={scope} onClose={() => setRecording(false)} />}
      {voidTarget && <VoidDialog payment={voidTarget} noun={noun} onClose={() => setVoidTarget(null)} />}
    </section>
  )
}

function VoidDialog({ payment, noun, onClose }: { payment: Payment; noun: string; onClose: () => void }) {
  const online = useOnline()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async () => {
    setBusy(true); setError(null)
    try {
      await performWrite({ label: `Void ${noun} ${payment.paymentNumber ?? ''}`, type: 'payments.void', entity: 'payments', request: { method: 'DELETE', path: `/accounting/payments/${payment.id}`, ...(payment.branchId ? { branch: payment.branchId } : {}) } })
      invalidateApi(); onClose()
    } catch (e) { setError(e instanceof ApiError ? e.message : (e as Error).message) } finally { setBusy(false) }
  }
  return (
    <Modal title={`Void this ${noun}?`} onClose={() => !busy && onClose()} footer={<><button className={btn} disabled={busy} onClick={onClose}>Keep {noun}</button><button className={btnDanger} disabled={busy} onClick={() => void run()}>{busy ? 'Voiding...' : `Void ${noun}`}</button></>}>
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      <p className="text-sm text-neutral-500">{money(payment.amount)} from {payment.partyName ?? 'this party'} will be reversed in the ledger and taken off the invoice(s) it paid. An invoice with no other payment becomes editable again.</p>
      {!online && <p className="text-xs text-neutral-500">You are offline. This is saved on this device and sent when you are back online.</p>}
    </Modal>
  )
}

/** Read-only view of one payment: who paid, into which account, which invoice(s) it settled and where it came from. */
function PaymentDetail({ payment, onClose }: { payment: Payment; onClose: () => void }) {
  const isCustomer = payment.partyType === 'CUSTOMER'
  const link = receiptLink(payment)
  const fields: [string, React.ReactNode][] = [
    ['Payment ID', payment.paymentNumber ?? '—'], [isCustomer ? 'Customer' : 'Vendor', payment.partyName ?? '—'], ['Date', new Date(payment.paymentDate).toLocaleDateString()],
    ['Amount', <b key="a" className="tabular-nums">{money(payment.amount)}</b>], ['Method', payment.method], ['Account', payment.accountName ?? '—'],
    ['Cash receipt', link ? <Link key="r" className="text-teal-700 hover:underline dark:text-teal-300" to={link}>{payment.displayReference}</Link> : payment.receipt ? payment.displayReference : '—'],
    ['Reference', payment.receipt ? '—' : payment.displayReference || '—'], ['Notes', payment.notes || '—'],
  ]
  return (
    <Modal title={`Payment ${new Date(payment.paymentDate).toLocaleDateString()}`} onClose={onClose} wide footer={<button className={btn} onClick={onClose}>Close</button>}>
      {payment.deletedAt && <p className="text-sm text-neutral-500">Voided {new Date(payment.deletedAt).toLocaleDateString()}</p>}
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">{fields.map(([k, v]) => <div key={k}><dt className="text-neutral-500">{k}</dt><dd>{v}</dd></div>)}</dl>
      <div>
        <h3 className="mb-2 text-sm font-medium">{isCustomer ? 'Applied to sale invoices' : 'Applied to purchases'}</h3>
        {payment.allocations.length === 0 ? <p className="text-sm text-neutral-500">Not applied to an invoice: the whole amount is an advance.</p> : (
          <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-300 text-sm dark:divide-neutral-800 dark:border-neutral-700">
            {payment.allocations.map((a) => (
              <li key={a.invoiceId} className="flex justify-between px-3 py-2"><Link className="text-teal-700 hover:underline dark:text-teal-300" to={a.invoiceType === 'SALE' ? `/sales?open=${a.invoiceId}` : `/purchases?open=${a.invoiceId}`}>{a.invoiceNumber ?? a.invoiceId}</Link><span className="tabular-nums">{money(a.amount)}</span></li>
            ))}
          </ul>
        )}
        {payment.unallocatedAmount > 0.01 && <p className="mt-2 text-sm"><b>{money(payment.unallocatedAmount)}</b> <span className="text-neutral-500">is held as an advance, not yet applied to an invoice.</span></p>}
      </div>
    </Modal>
  )
}

/** Record a sale receipt or a vendor payment, allocated to open invoices (optional); the rest is held as an advance. */
function RecordPayment({ partyType, defaultBranchId, onClose }: { partyType: PartyType; defaultBranchId: string | null; onClose: () => void }) {
  const { record } = useAuth()
  const online = useOnline()
  const bc = useBranchChoice()
  const isReceipt = partyType === 'CUSTOMER'
  const main = (record?.branches ?? []).find((b) => b.isMain && b.isActive) ?? bc.active[0]
  const [picked, setPicked] = useState(defaultBranchId ?? '')
  const branchId = bc.lockedBranchId ?? (picked || main?.id || '')
  const bscope = { branch: branchId || null }
  const customers = useApiQuery<CustomerRow[]>(isReceipt ? '/customers' : null, undefined, bscope)
  const vendors = useApiQuery<Vendor[]>(!isReceipt ? '/vendors' : null, undefined, bscope)
  const accounts = useApiQuery<Account[]>('/accounting/accounts')
  const [partyId, setPartyId] = useState('')
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState<PaymentMethod>('CASH')
  const [paymentDate, setPaymentDate] = useState(todayIso())
  const [notes, setNotes] = useState('')
  const [sel, setSel] = useState<Record<string, number>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const draft = useDialogDraft(isReceipt ? 'receipt-payment' : 'payment', true, { picked, partyId, amount, method, paymentDate, notes, sel },
    (d) => { setPicked(d.picked); setPartyId(d.partyId); setAmount(d.amount); setMethod(d.method); setPaymentDate(d.paymentDate); setNotes(d.notes); setSel(d.sel) },
    (d) => !d.partyId && !d.amount && !d.notes.trim())
  const discard = () => { draft.clear(); setPicked(defaultBranchId ?? ''); setPartyId(''); setAmount(''); setMethod('CASH'); setPaymentDate(todayIso()); setNotes(''); setSel({}) }

  const sales = useApiQuery<Sale[]>(isReceipt && partyId ? '/sales' : null, { customerId: partyId, ...(branchId ? { branchId } : {}) }, bscope)
  const purchases = useApiQuery<Purchase[]>(!isReceipt && partyId ? '/purchases' : null, { vendorId: partyId, ...(branchId ? { branchId } : {}) }, bscope)
  const openInvoices = useMemo<OpenInvoice[]>(() => {
    if (!partyId) return []
    if (isReceipt) return (Array.isArray(sales.data) ? sales.data : []).filter((s) => s.grandTotal - s.amountPaid > 0.01).map((s) => ({ invoiceType: 'SALE' as const, invoiceId: s.id, invoiceNumber: s.invoiceNumber, outstanding: s.grandTotal - s.amountPaid }))
    return (Array.isArray(purchases.data) ? purchases.data : []).filter((p) => p.grandTotal - p.amountPaid > 0.01).map((p) => ({ invoiceType: 'PURCHASE' as const, invoiceId: p.id, invoiceNumber: p.purchaseNumber, outstanding: p.grandTotal - p.amountPaid }))
  }, [partyId, isReceipt, sales.data, purchases.data])

  const accountId = paymentAccountId(accounts.data ?? [], method)
  const amountNum = Number(amount) || 0
  const allocated = Object.values(sel).reduce((s, v) => s + v, 0)
  const remainder = amountNum - allocated
  const isAdvance = !!partyId && amountNum > 0 && remainder > 0.005
  const adv = advanceLabel(partyType, allocated, remainder, money)
  const canSubmit = !!partyId && amountNum > 0 && !!accountId && remainder >= -0.01

  const toggle = (id: string, outstanding: number) => setSel((prev) => { const n = { ...prev }; if (id in n) delete n[id]; else n[id] = Math.min(outstanding, Math.max(amountNum - allocated, 0)); return n })

  const submit = async () => {
    const allocations = openInvoices.filter((i) => sel[i.invoiceId] > 0).map((i) => ({ invoiceType: i.invoiceType, invoiceId: i.invoiceId, amount: sel[i.invoiceId] }))
    setBusy(true); setError(null)
    try {
      await performWrite({
        label: `${isReceipt ? 'Receipt' : 'Payment'} ${money(amountNum)}`, type: 'payments.create', entity: 'payments',
        // No branchId: a payment lands in the branch of the party it pays.
        request: { method: 'POST', path: '/accounting/payments', body: { partyType, partyId, amount: amountNum, method, accountId, paymentDate, notes: notes || undefined, allocations: allocations.length ? allocations : undefined } },
      })
      draft.clear(); invalidateApi(); onClose()
    } catch (e) { setError(e instanceof ApiError ? e.message : (e as Error).message) } finally { setBusy(false) }
  }

  const partyOptions = isReceipt ? (customers.data ?? []).map((c) => ({ value: c.id, label: c.territory ? `${c.name} (${c.territory})` : c.name })) : (vendors.data ?? []).map((v) => ({ value: v.id, label: v.company }))
  return (
    <Modal title={isReceipt ? 'Record a Sale Receipt' : 'Record a Payment'} onClose={() => !busy && onClose()} wide footer={<><button className={btn} disabled={busy} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={!canSubmit || busy} onClick={() => void submit()}>{busy ? 'Saving...' : isReceipt ? 'Record Receipt' : 'Record Payment'}</button></>}>
      {draft.resumed && <DraftNotice what={isReceipt ? 'receipt' : 'payment'} onDiscard={discard} />}
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!online && <p className="text-xs text-neutral-500">You are offline. This is saved on this device and sent when you are back online.</p>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-sm">Branch
          {bc.lockedBranchId ? <input className={inputCls} readOnly disabled value={(record?.branches ?? []).find((b) => b.id === branchId)?.name ?? ''} /> : (
            <Select className={inputCls} aria-label="Branch" value={branchId} onChange={(e) => { setPicked(e.target.value); setPartyId(''); setSel({}) }}>
              {bc.active.map((b) => <option key={b.id} value={b.id}>{b.isMain ? `${b.name} (Main)` : b.name}</option>)}
            </Select>
          )}
        </label>
        <div className="text-sm">{isReceipt ? 'Customer' : 'Vendor'}<SearchSelect label={isReceipt ? 'Customer' : 'Vendor'} value={partyId} options={partyOptions} onChange={(v) => { setPartyId(v); setSel({}) }} placeholder={branchId ? `Select a ${isReceipt ? 'customer' : 'vendor'}` : 'Select a branch first'} disabled={!branchId} /></div>
        <label className="block text-sm">Amount<input className={inputCls} type="number" inputMode="decimal" min="0" step="1" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <label className="block text-sm">Method
          <Select className={inputCls} value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>{PAYMENT_METHODS.filter((m) => m.value !== 'CREDIT').map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</Select>
        </label>
        <label className="block text-sm">Date<input className={inputCls} type="date" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} /></label>
        <label className="block text-sm">Description / notes<input className={inputCls} placeholder={isAdvance ? adv : 'Optional'} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
      </div>
      {isAdvance && <p className="rounded-lg border border-teal-600/40 bg-teal-50 p-3 text-sm dark:bg-teal-900/20"><b className="tabular-nums">{money(remainder)}</b> {isReceipt ? 'will be held as an advance from' : 'will be held as an advance with'} this {isReceipt ? 'customer' : 'vendor'}. It is saved as &ldquo;{notes.trim() || adv}&rdquo;{isReceipt ? ', and offered on their next sale.' : ', and offered on your next purchase from them.'}</p>}
      {partyId && (
        <div className="space-y-2 rounded-lg border border-neutral-300 p-3 dark:border-neutral-700">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-medium">Allocate to open invoices (optional)</h4>
            <span className={`rounded-full border px-2 py-0.5 text-xs ${remainder < -0.01 ? 'border-red-600 text-red-600' : 'border-neutral-300 dark:border-neutral-600'}`}>{remainder >= 0 ? `Remainder → advance: ${money(remainder)}` : `Over-allocated by ${money(Math.abs(remainder))}`}</span>
          </div>
          {openInvoices.length === 0 ? <p className="text-sm text-neutral-500">No open invoices for this party — the full amount will post as an advance.</p> : (
            <ul className="max-h-56 space-y-2 overflow-y-auto">
              {openInvoices.map((inv) => {
                const checked = inv.invoiceId in sel
                return (
                  <li key={inv.invoiceId} className="flex flex-wrap items-center gap-3 text-sm">
                    <input type="checkbox" aria-label={`Allocate ${inv.invoiceNumber}`} checked={checked} onChange={() => toggle(inv.invoiceId, inv.outstanding)} />
                    <span className="flex-1">{inv.invoiceNumber}</span>
                    <span className="text-neutral-500">Outstanding: {money(inv.outstanding)}</span>
                    {checked && <input className={`${inputCls} w-28`} type="number" min="0" step="1" aria-label={`Amount for ${inv.invoiceNumber}`} value={sel[inv.invoiceId]} onChange={(e) => setSel((p) => ({ ...p, [inv.invoiceId]: Number(e.target.value) }))} />}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </Modal>
  )
}
