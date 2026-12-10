import { useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { ApiError } from '@/api/client'
import { useAuth } from '@/auth/auth-store'
import { can, isAdmin } from '@/auth/permissions'
import { DraftNotice } from '@/components/ui/DraftNotice'
import { useDialogDraft } from '@/lib/form-draft'
import { BadgeSelect } from '@/components/ui/BadgeSelect'
import { DataNotice } from '@/components/ui/DataNotice'
import { btn, btnPrimary, inputCls, Modal } from '@/components/ui/Modal'
import { SearchSelect } from '@/components/ui/SearchSelect'
import { useOnline } from '@/hooks/useOnline'
import { formatRs, wholeAmount } from '@/lib/money'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import { useSyncEngine } from '@/sync/runtime'
import { uuidv7 } from '@/sync/ids'
import { useBranchChoice } from '../shared/branch'
import { dealerPriceFromCp } from '../purchases/lines'
import type { CustomerRow } from '../customers/api'
import type { ProductRow } from '../products/api'
import { PAYMENT_METHODS, type CustomerAdvance, type LastPrice, type OrderBooker, type PaymentMethod, type PaymentStatus } from './api'
import { bodyOf, usePendingOps, useProductBatches } from './data'
import {
  allocateAcrossBatches, belowFloor, eligibleBatches, EMPTY_DRAFT, lineTotal, round2, splitPaidAndBonus, usedByBatch, validateEntry, withRemainingStock,
  type EntryDraft, type SaleLine,
} from './lines'

let seq = 0
const money = (n: number) => n.toFixed(2)

/** New Sale: the web app's screen and rules, usable from saved data when offline (the server numbers and posts it later). */
export default function NewSalePage() {
  const { record } = useAuth()
  const online = useOnline()
  const nav = useNavigate()
  const engine = useSyncEngine()
  const bc = useBranchChoice()
  // Only an admin books for someone else; everyone else is their own Order Booker (the field is read-only), as on the web.
  const canPickBooker = isAdmin(record)
  const canViewPrices = can(record, 'sales:view_prices')

  // The sale's branch is the form's own field: locked for branch users, the main branch by default for admins.
  const [picked, setPicked] = useState('')
  const main = (record?.branches ?? []).find((b) => b.isMain && b.isActive) ?? bc.active[0]
  const branchId = bc.lockedBranchId ?? (picked || main?.id || '')

  const customers = useApiQuery<CustomerRow[]>('/customers', undefined, { branch: branchId || null })
  const products = useApiQuery<ProductRow[]>('/products', undefined, { branch: branchId || null })
  const bookers = useApiQuery<OrderBooker[]>(canPickBooker && branchId ? '/sales/order-bookers' : null, { branchId })
  const pendingCustomers = usePendingOps('customers', 'customers.create')

  const [customerId, setCustomerId] = useState('') // '' = walk-in
  const [method, setMethod] = useState<PaymentMethod>('CASH')
  const [detailsCollapsed, setDetailsCollapsed] = useState(false)
  const [status, setStatus] = useState<PaymentStatus>('UNPAID')
  const [partialAmount, setPartialAmount] = useState('')
  const [pickedBooker, setPickedBooker] = useState('')
  const [notes, setNotes] = useState('')
  const [lines, setLines] = useState<SaleLine[]>([])
  const [editing, setEditing] = useState<{ groupId: string; serial: number; draft: EntryDraft } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const opId = useRef(uuidv7()) // one id per sale: pressing Complete twice, or a retry, cannot create two invoices
  // An unfinished sale is kept as a draft: leave for another menu and come back to find it as it was (entry row excluded).
  const draft = useDialogDraft('sale', true, { picked, pickedBooker, customerId, method, status, partialAmount, notes, lines },
    (d) => { setPicked(d.picked); setPickedBooker(d.pickedBooker); setCustomerId(d.customerId); setMethod(d.method); setStatus(d.status); setPartialAmount(d.partialAmount); setNotes(d.notes); setLines(d.lines) },
    (d) => d.lines.length === 0 && !d.customerId)
  const discardDraft = () => { draft.clear(); setPicked(''); setPickedBooker(''); setCustomerId(''); setMethod('CASH'); setStatus('UNPAID'); setPartialAmount(''); setNotes(''); setLines([]); setEditing(null) }

  const ownId = record?.userId ?? ''
  const bookerId = pickedBooker && (bookers.data ?? []).some((o) => o.id === pickedBooker) ? pickedBooker : ownId
  const bookerName = (bookers.data ?? []).find((o) => o.id === bookerId)?.name ?? record?.fullName ?? ''

  const customerOptions = useMemo(
    () => [
      ...(customers.data ?? []).map((c) => ({ value: c.id, label: c.name, hint: c.phone })),
      ...pendingCustomers.map((o) => ({ value: o.clientId, label: String(bodyOf(o).name ?? ''), hint: 'pending · not on server yet' })),
    ],
    [customers.data, pendingCustomers],
  )
  const pendingCustomerOp = pendingCustomers.find((o) => o.clientId === customerId)

  const grandTotal = round2(lines.reduce((s, l) => s + lineTotal(l), 0))
  // Paid = the whole total, Unpaid = nothing; only Partial takes a typed amount (as the web form does).
  const amountPaid = status === 'PAID' ? money(grandTotal) : status === 'UNPAID' ? '0' : partialAmount

  // The customer's unspent advance can pay this invoice (online only; the server decides how much).
  const advance = useApiQuery<CustomerAdvance>(customerId && !pendingCustomerOp && branchId ? `/sales/customer-advance/${customerId}` : null, { branchId })
  // The choice belongs to the customer it was made for; picking another customer starts fresh.
  const [choice, setChoice] = useState<{ customer: string; apply: boolean; declined: boolean }>({ customer: '', apply: false, declined: false })
  const mine = choice.customer === customerId
  const applyAdvance = mine && choice.apply
  const advanceDeclined = mine && choice.declined
  const setApplyAdvance = (fn: boolean | ((v: boolean) => boolean)) => setChoice({ customer: customerId, declined: false, apply: typeof fn === 'function' ? fn(applyAdvance) : fn })
  const setAdvanceDeclined = (declined: boolean) => setChoice({ customer: customerId, apply: false, declined })
  const [advancePrompt, setAdvancePrompt] = useState(false)
  const advBalance = advance.data?.advanceBalance ?? 0
  const advOffer = Math.min(advBalance, grandTotal)
  const advOffered = online && !!advance.data?.canApply && advBalance > 0.005 && advOffer > 0.005
  const advUsed = applyAdvance && advOffered ? advOffer : 0

  const changeBranch = (b: string) => {
    if (b === branchId) return
    setPicked(b); setPickedBooker(''); setCustomerId(''); setLines([]); setEditing(null)
  }

  const onCommit = (newLines: SaleLine[], replaceGroupId: string | null) => {
    setLines((prev) => {
      const at = replaceGroupId ? prev.findIndex((l) => l.groupId === replaceGroupId) : -1
      if (at < 0) return [...prev, ...newLines]
      const rest = prev.filter((l) => l.groupId !== replaceGroupId)
      rest.splice(at, 0, ...newLines)
      return rest
    })
    setEditing(null)
  }
  const onEdit = (line: SaleLine) => {
    const group = lines.filter((l) => l.groupId === line.groupId)
    const first = group[0]
    setEditing({
      groupId: line.groupId, serial: lines.findIndex((l) => l.groupId === line.groupId) + 1,
      draft: {
        productId: first.productId, batchId: first.batchId, quantity: String(group.reduce((s, l) => s + l.quantity, 0)),
        bonusQuantity: group.some((l) => l.bonus) ? String(group.reduce((s, l) => s + l.bonus, 0)) : '', unitPrice: String(first.unitPrice),
        discountPercent: first.discountPercent === undefined ? '' : String(first.discountPercent), taxPercent: first.taxPercent === undefined ? '' : String(first.taxPercent),
      },
    })
  }

  const submit = async (apply?: boolean) => {
    if (!branchId || lines.length === 0 || saving) return
    setSaving(true)
    setError(null)
    const items = lines.map((l) => ({
      productId: l.productId,
      // A bonus-only row (quantity 0) has no paid batch pick.
      manualAllocations: l.quantity > 0 ? [{ batchId: l.batchId, quantity: l.quantity }] : [],
      quantity: l.quantity,
      bonusQuantity: l.bonus || undefined,
      bonusManualAllocations: l.bonus > 0 ? [{ batchId: l.batchId, quantity: l.bonus }] : undefined,
      unitPrice: l.unitPrice, discountPercent: l.discountPercent, taxPercent: l.taxPercent,
    }))
    const body = {
      branchId,
      orderBookerId: canPickBooker ? bookerId : undefined,
      customerId: customerId || undefined,
      paymentMethod: method, paymentStatus: status, amountPaid: Number(amountPaid) || 0,
      applyAdvance: (apply ?? advUsed > 0) && advOffered ? true : undefined,
      items,
      notes: notes.trim() || undefined,
      clientOpId: opId.current,
    }
    try {
      const r = await performWrite({
        label: `Sale · ${customerOptions.find((c) => c.value === customerId)?.label ?? 'Walk-in'} · ${wholeAmount(grandTotal)}`,
        type: 'sales.create', entity: 'sales', clientId: opId.current, replaySafe: true,
        dependsOn: pendingCustomerOp ? [pendingCustomerOp.opId] : undefined,
        request: { method: 'POST', path: '/sales', body, idFrom: 'id' },
      })
      invalidateApi()
      void engine?.syncNow()
      setNotice(r.status === 'queued' ? 'Saved on this device. It is sent when you are online; the server then gives it its invoice number.' : 'Sale completed.')
      // Stay on the page for the next sale, on the same branch.
      opId.current = uuidv7()
      draft.clear(); setNotes('')
      setLines([]); setEditing(null); setCustomerId(''); setStatus('UNPAID'); setPartialAmount(''); setChoice({ customer: '', apply: false, declined: false })
    } catch (e) {
      setError(e instanceof ApiError ? e.message : (e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const complete = () => {
    // Ask before posting: an unspent advance should not be skipped by accident.
    if (advOffered && !applyAdvance && !advanceDeclined) return setAdvancePrompt(true)
    void submit()
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">New Sale</h1>
          <p className="text-sm text-neutral-500">{branchId ? `Selling from ${(record?.branches ?? []).find((b) => b.id === branchId)?.name ?? ''}` : 'Selling'}</p>
        </div>
        <Link className={btn} to="/sales">Back</Link>
      </div>
      {!online && <p role="status" className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-100">Offline: this sale is saved on the device and sent later. Stock shown is from the last time you were online.</p>}
      <DataNotice fromCache={products.fromCache} cachedAt={products.cachedAt} />
      {draft.resumed && <DraftNotice what="sale" onDiscard={discardDraft} />}
      {notice && <p role="status" className="rounded-lg bg-teal-50 p-2 text-sm text-teal-900 dark:bg-teal-900/30 dark:text-teal-100">{notice}</p>}
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      <button type="button" className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg border border-neutral-300 px-3 text-left text-sm dark:border-neutral-700" aria-expanded={!detailsCollapsed} aria-controls="sale-details" onClick={() => setDetailsCollapsed((c) => !c)}>
        <span className="min-w-0 truncate"><b>Sale details</b>{detailsCollapsed && <span className="text-neutral-500"> · {customerOptions.find((c) => c.value === customerId)?.label ?? 'Walk-in'} · {PAYMENT_METHODS.find((m) => m.value === method)?.label} · {bookerName}</span>}</span>
        <span aria-hidden>{detailsCollapsed ? '▸' : '▾'}</span>
      </button>
      <div id="sale-details" hidden={detailsCollapsed} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-sm">Customer
          <SearchSelect label="Customer" value={customerId} options={customerOptions} onChange={setCustomerId} emptyLabel="Walk-in (no customer)" disabled={!branchId} />
        </label>
        <label className="block text-sm">Payment method
          <select className={inputCls} value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
            {PAYMENT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </label>
        <label className="block text-sm">Branch *
          {bc.lockedBranchId ? (
            <input className={inputCls} readOnly disabled value={(record?.branches ?? []).find((b) => b.id === branchId)?.name ?? ''} />
          ) : (
            <select className={inputCls} aria-label="Branch" value={branchId} onChange={(e) => changeBranch(e.target.value)}>
              <option value="">Select branch</option>
              {bc.active.map((b) => <option key={b.id} value={b.id}>{b.isMain ? `${b.name} (Main)` : b.name}</option>)}
            </select>
          )}
        </label>
        <label className="block text-sm">Order Booker
          {canPickBooker ? (
            <select className={inputCls} aria-label="Order Booker" value={bookerId} onChange={(e) => setPickedBooker(e.target.value)}>
              {(bookers.data ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              {!(bookers.data ?? []).some((o) => o.id === bookerId) && <option value={bookerId}>{bookerName}</option>}
            </select>
          ) : (
            <input className={inputCls} readOnly disabled value={bookerName} />
          )}
        </label>
      </div>

      <div className="space-y-2">
        <h2 className="text-sm font-medium">Line items</h2>
        <EntryRow
          key={`${editing?.groupId ?? 'new'}-${lines.length === 0 ? 'empty' : 'lines'}-${notice ?? ''}`}
          products={products.data ?? []} productsLoading={products.loading && !products.data} branchId={branchId} customerId={customerId && !pendingCustomerOp ? customerId : ''}
          lines={lines} editing={editing} canViewPrices={canViewPrices} admin={isAdmin(record)} onCommit={onCommit} onCancelEdit={() => setEditing(null)}
        />
        <ul className="space-y-1" aria-label="Sale lines">
          {lines.map((l, i) => (
            <li key={l.key} className={`flex items-center justify-between gap-2 rounded-lg border border-neutral-300 p-2 text-sm dark:border-neutral-700 ${editing?.groupId === l.groupId ? 'border-teal-600' : ''}`} data-testid={`line-${i}`}>
              <button className="min-w-0 flex-1 text-left" onClick={() => onEdit(l)}>
                <span className="font-medium">{l.productName}</span>
                <span className="block text-xs text-neutral-500">Batch {l.batchNumber} · {l.quantity}{l.bonus ? ` + ${l.bonus} free` : ''} × {wholeAmount(l.unitPrice)}{l.discountPercent ? ` · −${l.discountPercent}%` : ''}{l.taxPercent ? ` · +${l.taxPercent}% tax` : ''}</span>
              </button>
              <span className="tabular-nums">{wholeAmount(lineTotal(l))}</span>
              <button className={`${btn} text-red-700 dark:text-red-400`} aria-label={`Remove ${l.productName}`} onClick={() => setLines((p) => p.filter((x) => x.key !== l.key))}>✕</button>
            </li>
          ))}
        </ul>
        <p className="text-xs text-neutral-500">Each line defaults to the nearest-expiry batch; a quantity beyond that batch's stock splits into the next batches.</p>
      </div>

      {advOffered && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-teal-600/40 bg-teal-50 p-3 text-sm dark:bg-teal-900/20">
          <p>
            This customer has <b className="tabular-nums">{wholeAmount(advBalance)}</b> advance.{' '}
            {applyAdvance ? <><b className="tabular-nums">{wholeAmount(advUsed)}</b> will be paid from it{advBalance - advUsed > 0.005 && <> and <b className="tabular-nums">{wholeAmount(advBalance - advUsed)}</b> stays as advance</>}.</> : 'Do you want to adjust it in this invoice?'}
          </p>
          <button className={applyAdvance ? btn : btnPrimary} onClick={() => setApplyAdvance((v) => !v)}>{applyAdvance ? "Don't apply" : 'Apply advance'}</button>
        </div>
      )}

      <div className="flex flex-wrap items-end justify-between gap-4 rounded-lg border border-neutral-300 p-3 dark:border-neutral-700">
        <div className="grid grid-cols-2 gap-3">
          {/* Payment status and Amount paid are for admins; everyone else books the order unpaid (as on the web). */}
          {isAdmin(record) && <>
          <label className="block text-sm">Payment status
            <select className={inputCls} value={status} onChange={(e) => setStatus(e.target.value as PaymentStatus)}>
              <option value="UNPAID">Unpaid</option><option value="PARTIAL">Partial</option><option value="PAID">Paid</option>
            </select>
          </label>
          <label className="block text-sm">Amount paid
            <input className={inputCls} type="number" step="0.01" min={0} value={amountPaid} readOnly={status !== 'PARTIAL'} onChange={(e) => setPartialAmount(e.target.value)} />
          </label>
          </>}
          <label className="col-span-2 block text-sm">Remarks
            <input className={inputCls} placeholder="Optional" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </label>
        </div>
        <div className="text-right">
          <p className="text-xs text-neutral-500">Grand total</p>
          <p className="text-2xl font-semibold tabular-nums" data-testid="grand-total">{wholeAmount(grandTotal)}</p>
          {!online && <p className="text-xs text-neutral-500">Estimate; the server calculates the final amount.</p>}
        </div>
      </div>

      <div className="flex justify-end gap-2">
        <button className={btn} onClick={() => { draft.clear(); nav('/sales') }}>Cancel</button>
        <button className={btnPrimary} disabled={saving || !branchId || lines.length === 0} onClick={complete}>{saving ? 'Selling…' : 'Complete Sale'}</button>
      </div>

      {advancePrompt && (
        <Modal title="Apply customer advance?" onClose={() => setAdvancePrompt(false)} footer={<>
          <button className={btn} onClick={() => { setAdvancePrompt(false); setAdvanceDeclined(true); void submit(false) }}>No, keep unpaid</button>
          <button className={btnPrimary} onClick={() => { setAdvancePrompt(false); setApplyAdvance(true); void submit(true) }}>Apply advance</button>
        </>}>
          <p className="text-sm">This customer has <b className="tabular-nums">{wholeAmount(advBalance)}</b> advance. Apply <b className="tabular-nums">{wholeAmount(advOffer)}</b> to this invoice?</p>
        </Modal>
      )}
    </section>
  )
}

/** "Last sold to this customer: Rs. 425 (03/12/2026)" and how the price being typed compares (higher is good when selling). */
function LastPriceHint({ last, current }: { last: LastPrice; current: number }) {
  if (last.price === null) return null
  const diff = current - last.price
  const tone = diff === 0 ? 'text-neutral-500' : diff > 0 ? 'text-green-600' : 'text-red-600'
  return (
    <div className="mt-1 max-w-full text-[11px] leading-tight">
      <p className="text-neutral-500">Last sold to this customer: {formatRs(last.price)}{last.date && ` (${new Date(last.date).toLocaleDateString()})`}</p>
      <p className={`flex items-center gap-0.5 ${tone}`}>{diff > 0 && '↑ '}{diff < 0 && '↓ '}{diff === 0 ? 'Same price' : `${formatRs(Math.abs(diff))} ${diff > 0 ? 'higher' : 'lower'}`}</p>
    </div>
  )
}

function EntryRow({
  products, productsLoading, branchId, customerId, lines, editing, canViewPrices, admin, onCommit, onCancelEdit,
}: {
  products: ProductRow[]; productsLoading: boolean; branchId: string; customerId: string; lines: SaleLine[]
  editing: { groupId: string; serial: number; draft: EntryDraft } | null; canViewPrices: boolean; admin: boolean
  onCommit: (lines: SaleLine[], replaceGroupId: string | null) => void; onCancelEdit: () => void
}) {
  const [draft, setDraft] = useState<EntryDraft>(editing?.draft ?? EMPTY_DRAFT)
  const [priceTouched, setPriceTouched] = useState(!!editing) // a typed price is never overwritten by auto-fill
  const [attempted, setAttempted] = useState(false)
  const product = products.find((p) => p.id === draft.productId)
  const batches = useProductBatches(draft.productId || null, branchId || null)
  const available = useMemo(
    () => withRemainingStock(eligibleBatches(batches.data ?? []), usedByBatch(lines, editing?.groupId)),
    [batches.data, lines, editing?.groupId],
  )
  const batchId = available.some((b) => b.id === draft.batchId) ? draft.batchId : (available[0]?.id ?? '')
  const last = useApiQuery<LastPrice[]>(customerId && draft.productId ? '/sales/last-price' : null, { customerId, productIds: draft.productId, branchId })
  const lastRow = (last.data ?? []).find((r) => r.productId === draft.productId)
  // The unit price always starts at TP. What the customer paid last time is shown under the field, never put in it.
  const priceFor = () => product?.tp ?? 0
  const unitPrice = priceTouched || !draft.productId ? draft.unitPrice : String(priceFor())
  const stockKnown = !!draft.productId && !batches.loading && batches.data !== undefined

  const errors = validateEntry(draft, { unitPrice, cp: product?.cp ?? 0, hasProduct: !!product, available, stockKnown, isAdmin: admin, canViewPrices })
  const floorError = !!product && belowFloor(unitPrice, draft.discountPercent, product.cp, admin) ? errors.unitPrice : undefined
  const set = (patch: Partial<EntryDraft>) => setDraft((d) => ({ ...d, ...patch }))
  const clear = () => { setDraft(EMPTY_DRAFT); setPriceTouched(false); setAttempted(false); if (editing) onCancelEdit() }

  const commit = () => {
    setAttempted(true)
    if (Object.keys(errors).length > 0) return
    const paid = Number(draft.quantity) || 0
    const { allocations, unmet } = allocateAcrossBatches(available, batchId, paid + (Number(draft.bonusQuantity) || 0))
    if (unmet > 0 || allocations.length === 0) return
    const groupId = editing?.groupId ?? `group-${++seq}`
    const entered = Number(unitPrice)
    const keepTyped = priceTouched
    onCommit(
      splitPaidAndBonus(allocations, paid).map(({ batch, quantity, bonus }, i) => ({
        key: `${groupId}-${i}-${++seq}`, groupId, productId: draft.productId, productName: product?.name ?? '', batchId: batch.id, batchNumber: batch.batchNumber,
        quantity, bonus, unitPrice: i === 0 || keepTyped ? entered : priceFor(),
        discountPercent: draft.discountPercent === '' ? undefined : Number(draft.discountPercent),
        taxPercent: draft.taxPercent === '' ? undefined : Number(draft.taxPercent),
      })),
      editing?.groupId ?? null,
    )
    setDraft(EMPTY_DRAFT); setPriceTouched(false); setAttempted(false)
  }

  const preview = lineTotal({ quantity: Number(draft.quantity) || 0, unitPrice: Number(unitPrice) || 0, discountPercent: Number(draft.discountPercent) || 0, taxPercent: Number(draft.taxPercent) || 0 })
  const err = (k: string) => attempted && errors[k] && <span role="alert" className="block text-xs text-red-600 dark:text-red-400">{errors[k]}</span>
  const num = (label: string, key: keyof EntryDraft, value = draft[key], onChange?: (v: string) => void, extra: object = {}) => (
    <div>
      <label className="block text-xs text-neutral-500">{label}
        <input className={inputCls} type="number" inputMode="decimal" min={0} step="any" value={value} onChange={(e) => (onChange ? onChange(e.target.value) : set({ [key]: e.target.value }))} {...extra} />
      </label>
      {key === 'unitPrice' ? (floorError && <span role="alert" className="block text-xs text-red-600 dark:text-red-400">{floorError}</span>) : err(key)}
      {key === 'quantity' && draft.productId && stockKnown && <p className="text-[11px] leading-tight text-neutral-500">In stock: {available.reduce((n, b) => n + b.quantity, 0)}</p>}
      {key === 'bonusQuantity' && <p className="text-[11px] leading-tight text-neutral-500">Free units</p>}
      {key === 'unitPrice' && customerId && lastRow && <LastPriceHint last={lastRow} current={Number(unitPrice) || 0} />}
    </div>
  )

  return (
    <div role="group" aria-label="New line item" className="space-y-2 rounded-lg border border-neutral-300 bg-neutral-50 p-3 dark:border-neutral-700 dark:bg-neutral-900/50" onKeyDown={(e) => { if (e.key === 'Escape') clear() }}>
      {editing && <p className="text-xs text-teal-700 dark:text-teal-300">Editing line {editing.serial}. Press Enter on Tax % to update, Esc to cancel.</p>}
      <div>
        <SearchSelect
          label="Product" value={draft.productId} placeholder={productsLoading ? 'Loading products…' : 'Search product or generic name'} disabled={!branchId}
          options={products.map((p) => ({ value: p.id, label: p.name, pack: p.packing, hint: p.genericName }))} hintSearchLabel="Search by generic name"
          onChange={(id) => { set({ productId: id, batchId: '', unitPrice: '' }); setPriceTouched(false) }}
        />
        {err('product')}
        {product && canViewPrices && <p className="mt-1 text-xs font-semibold leading-tight">TP {wholeAmount(product.tp)} · CP {wholeAmount(product.cp)} · DP {wholeAmount(dealerPriceFromCp(product.cp))}{product.rp !== undefined ? ` · RP ${wholeAmount(product.rp)}` : ''}</p>}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {/* One choice, two views: picking a batch picks its expiry and the other way round. */}
        <BadgeSelect label="Batch #" value={batchId} disabled={!draft.productId || available.length === 0} placeholder={draft.productId ? 'No stock' : 'Auto (FEFO)'}
          options={available.map((b) => ({ value: b.id, label: b.batchNumber, badge: b.quantity }))} onChange={(id) => set({ batchId: id })} />
        <BadgeSelect label="Expiry" value={batchId} disabled={!draft.productId || available.length === 0} placeholder="Auto (FEFO)"
          options={available.map((b) => ({ value: b.id, label: new Date(b.expiryDate).toLocaleDateString('en-GB') }))} onChange={(id) => set({ batchId: id })} />
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {num('Qty', 'quantity')}
        {num('Bonus', 'bonusQuantity')}
        {num('Unit price', 'unitPrice', unitPrice, (v) => { set({ unitPrice: v }); setPriceTouched(true) })}
        {num('Disc %', 'discountPercent')}
        {num('Tax %', 'taxPercent')}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm">Total <b className="tabular-nums" data-testid="line-preview">{wholeAmount(preview)}</b></p>
        <div className="flex gap-2">
          {(editing || draft.productId) && <button className={btn} onClick={clear}>{editing ? 'Cancel edit' : 'Clear'}</button>}
          <button className={btnPrimary} onClick={commit}>{editing ? 'Update line' : 'Add line'}</button>
        </div>
      </div>
    </div>
  )
}
