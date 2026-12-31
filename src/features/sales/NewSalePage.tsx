import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { ApiError } from '@/api/client'
import { authStore, useAuth } from '@/auth/auth-store'
import { can, isAdmin } from '@/auth/permissions'
import { DraftNotice } from '@/components/ui/DraftNotice'
import { useDialogDraft } from '@/lib/form-draft'
import { BadgeSelect } from '@/components/ui/BadgeSelect'
import { DataNotice } from '@/components/ui/DataNotice'
import { btn, btnPrimary, inputCls, Modal } from '@/components/ui/Modal'
import { SearchSelect } from '@/components/ui/SearchSelect'
import { CustomerPicker } from './CustomerPicker'
import { useOnline } from '@/hooks/useOnline'
import { formatRs, moneyAmount, priceAmount, wholeAmount } from '@/lib/money'
import { removeFromCachedLists } from '@/offline/cache'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import type { OutboxOp } from '@/db'
import type { QueuedPayload } from '@/offline/replay-transport'
import { useSyncEngine } from '@/sync/runtime'
import { uuidv7 } from '@/sync/ids'
import { useBranchChoice } from '../shared/branch'
import { dealerPriceFromCp } from '../purchases/lines'
import type { CustomerRow } from '../customers/api'
import { CustomerFormDialog } from '../customers/CustomersPage'
import type { Sale, SaleItem } from './api'
import type { ProductRow } from '../products/api'
import type { ConfigBranch } from '../configurations/config-api'
import { PAYMENT_METHODS, type CustomerAdvance, type LastPrice, type OrderBooker, type PaymentMethod, type PaymentStatus } from './api'
import { bodyOf, usePendingOps, useProductBatches } from './data'
import {
  allocateAcrossBatches, belowFloor, eligibleBatches, EMPTY_DRAFT, lineTotal, mergeIdenticalSaleLines, saleCost, saleRate, splitPaidAndBonus, usedByBatch, validateEntry, withRemainingStock,
  type Batch, type EntryDraft, type SaleLine, type SaleRateMode,
} from './lines'
import { Select } from '@/components/ui/Select'
import { formatPacking } from '@/lib/packing'

let seq = 0
/** An OPEN delivery challan of the customer: goods already handed over; the sale bills them. */
type OpenChallan = { id: string; challanNumber: string; items: SaleItem[] }

/** Lines of an existing sale or challan, one per batch; a delivery challan's lines are locked (`fromChallan`). */
function linesFromItems(items: SaleItem[], prefix: string, challan?: { number: string }): SaleLine[] {
  return items.flatMap((item, index) => {
    const bonusOf = new Map<string, number>()
    for (const b of item.bonusAllocations ?? []) bonusOf.set(b.batchId, (bonusOf.get(b.batchId) ?? 0) + b.quantity)
    const at = (a: { batchId: string; batchNumber: string }, quantity: number, bonus: number): SaleLine => ({
      key: `${prefix}-${index}-${a.batchId}`, groupId: `${prefix}-${index}`, productId: item.productId, productName: item.productName,
      batchId: a.batchId, batchNumber: a.batchNumber, quantity, bonus, unitPrice: item.unitPrice, discountPercent: item.discountPercent, taxPercent: item.taxPercent,
      ...(challan ? { fromChallan: true, challanNumber: challan.number } : item.fromChallan ? { fromChallan: true } : {}),
    })
    const paid = item.batchAllocations.map((a) => { const bonus = bonusOf.get(a.batchId) ?? 0; bonusOf.delete(a.batchId); return at(a, a.quantity, bonus) })
    const bonusOnly = (item.bonusAllocations ?? []).filter((b) => bonusOf.has(b.batchId)).map((b) => { const bonus = bonusOf.get(b.batchId)!; bonusOf.delete(b.batchId); return at(b, 0, bonus) })
    return [...paid, ...bonusOnly]
  })
}
/** The branch's walk-in customer: flagged by the API, or (as a fallback) named like it. */
const isWalkInCustomer = (c: CustomerRow) => !!c.isWalkIn || c.name.trim().toLowerCase() === 'walk-in customer'
const linesFromChallan = (c: OpenChallan) => linesFromItems(c.items, `dc-${c.id}`, { number: c.challanNumber })


/** New Sale: the web app's screen and rules, usable from saved data when offline (the server numbers and posts it later). */
export default function NewSalePage({ editSale, queued }: { editSale?: Sale; queued?: OutboxOp } = {}) {
  // A sale made offline that is still waiting to be sent: edited in place in the outbox.
  const queuedBody = queued ? bodyOf<{ branchId?: string; customerId?: string; notes?: string }>(queued) : undefined
  const queuedLines = queued ? ((queued.payload as QueuedPayload).meta as { lines?: SaleLine[] } | undefined)?.lines : undefined
  const isEdit = !!editSale || !!queued
  // An order still waiting in Process Orders: saved as an order (no invoice number), and back to Pending Orders afterwards.
  const isPendingOrder = editSale?.status === 'PENDING' || !!queued
  const backTo = isPendingOrder ? '/sales/pending-orders' : '/sales'
  const { record } = useAuth()
  const online = useOnline()
  const nav = useNavigate()
  const engine = useSyncEngine()
  const bc = useBranchChoice()
  // Only an admin books for someone else; everyone else is their own Order Booker (the field is read-only), as on the web.
  const canPickBooker = isAdmin(record)
  const canViewPrices = can(record, 'sales:view_prices')

  // The sale's branch is the form's own field: locked for branch users, the main branch by default for admins.
  const [picked, setPicked] = useState(editSale?.branchId ?? queuedBody?.branchId ?? '')
  const main = (record?.branches ?? []).find((b) => b.isMain && b.isActive) ?? bc.active[0]
  const branchId = editSale?.branchId ?? queuedBody?.branchId ?? bc.lockedBranchId ?? (picked || main?.id || '')

  const customers = useApiQuery<CustomerRow[]>('/customers', undefined, { branch: branchId || null })
  const products = useApiQuery<ProductRow[]>('/products', undefined, { branch: branchId || null })
  const bookers = useApiQuery<OrderBooker[]>(canPickBooker && branchId ? '/sales/order-bookers' : null, { branchId })
  const pendingCustomers = usePendingOps('customers', 'customers.create')

  const [customerId, setCustomerId] = useState(editSale?.customerId ?? queuedBody?.customerId ?? '') // '' = not chosen yet; an order always names a customer (the Walk-in Customer for a walk-in)
  const [method, setMethod] = useState<PaymentMethod>('CASH')
  const [detailsCollapsed, setDetailsCollapsed] = useState(false)
  const [folded, setFolded] = useState({ customer: false, add: false, pay: false })
  const fold = (k: keyof typeof folded) => setFolded((f) => ({ ...f, [k]: !f[k] }))
  const [showLines, setShowLines] = useState(false)
  const [status, setStatus] = useState<PaymentStatus>('UNPAID')
  const [partialAmount, setPartialAmount] = useState('')
  const [pickedBooker, setPickedBooker] = useState('')
  const [notes, setNotes] = useState(editSale?.notes ?? queuedBody?.notes ?? '')
  // The original sale's stock counts as available again while it is being edited.
  const restoreByBatch = useMemo(() => usedByBatch(editSale ? linesFromItems(editSale.items, 'existing') : []), [editSale])
  const [lines, setLines] = useState<SaleLine[]>(() => (editSale ? linesFromItems(editSale.items, 'existing') : queuedLines ?? []))
  // Delivery challans of the customer already put into this sale, and the confirm pop-up for making a new one.
  const [challanIds, setChallanIds] = useState<string[]>([])
  const [challanPrompt, setChallanPrompt] = useState(false)
  const [editing, setEditing] = useState<{ groupId: string; serial: number; draft: EntryDraft } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const opId = useRef(uuidv7()) // one id per sale: pressing Complete twice, or a retry, cannot create two invoices
  // An unfinished sale is kept as a draft: leave for another menu and come back to find it as it was (entry row excluded).
  const skipChallanReset = useRef(false) // a restored draft brings its own challan lines back
  const draft = useDialogDraft('sale', !isEdit, { picked, pickedBooker, customerId, method, status, partialAmount, notes, lines, challanIds },
    (d) => { skipChallanReset.current = !!d.customerId; setChallanIds(d.challanIds ?? []); setPicked(d.picked); setPickedBooker(d.pickedBooker); setCustomerId(d.customerId); setMethod(d.method); setStatus(d.status); setPartialAmount(d.partialAmount); setNotes(d.notes); setLines(d.lines) },
    (d) => d.lines.length === 0 && !d.customerId)
  const discardDraft = () => { draft.clear(); setPicked(''); setPickedBooker(''); setCustomerId(''); setMethod('CASH'); setStatus('UNPAID'); setPartialAmount(''); setNotes(''); setLines([]); setChallanIds([]); setEditing(null) }

  const ownId = record?.userId ?? ''
  const bookerId = pickedBooker && (bookers.data ?? []).some((o) => o.id === pickedBooker) ? pickedBooker : ownId
  const bookerName = editSale?.orderBookerName ?? (bookers.data ?? []).find((o) => o.id === bookerId)?.name ?? record?.fullName ?? ''

  // Only an admin can sell to the Walk-in Customer: for anyone else it is not offered on a new sale (an existing sale keeps it).
  const hideWalkIn = !isAdmin(record) && !isEdit
  const customerOptions = useMemo(
    () => [
      ...(customers.data ?? []).filter((c) => !(hideWalkIn && isWalkInCustomer(c))).map((c) => ({ value: c.id, label: c.name, hint: c.phone, place: c.territory || c.city })),
      ...pendingCustomers.map((o) => ({ value: o.clientId, label: String(bodyOf(o).name ?? ''), hint: 'pending · not on server yet' })),
    ],
    [customers.data, pendingCustomers, hideWalkIn],
  )
  const pendingCustomerOp = pendingCustomers.find((o) => o.clientId === customerId)
  const [addingCustomer, setAddingCustomer] = useState(false)
  const pickerOptions = useMemo(() => (hideWalkIn ? customerOptions : [{ value: '', label: 'Walk-in Customer' }, ...customerOptions]), [customerOptions, hideWalkIn])
  // A walk-in chosen earlier (a resumed draft) is cleared for someone who may not sell to it.
  const chosenWalkIn = hideWalkIn && (customers.data ?? []).some((c) => c.id === customerId && isWalkInCustomer(c))
  useEffect(() => { if (chosenWalkIn) setCustomerId('') }, [chosenWalkIn])

  // The invoice total is a whole amount (1,012.2 becomes 1,012); the lines keep their decimals.
  const grandTotal = Math.round(lines.reduce((s, l) => s + lineTotal(l), 0))
  // Paid = the whole total, Unpaid = nothing; only Partial takes a typed amount (as the web form does).
  const walkIn = !isEdit && !!(customers.data ?? []).find((c) => c.id === customerId)?.isWalkIn
  useEffect(() => { if (walkIn && status !== 'PAID') setStatus('PAID') }, [walkIn, status])
  const amountPaid = status === 'PAID' ? wholeAmount(grandTotal) : status === 'UNPAID' ? '0' : partialAmount

  // The customer's unspent advance can pay this invoice (online only; the server decides how much).
  const advance = useApiQuery<CustomerAdvance>(!isEdit && customerId && !pendingCustomerOp && branchId ? `/sales/customer-advance/${customerId}` : null, { branchId })
  // The customer's OPEN delivery challans: their items come into the sale, locked, when the first product is added.
  const openChallansQ = useApiQuery<OpenChallan[]>(!isEdit && customerId && !pendingCustomerOp && branchId && can(record, 'delivery_challan:read') ? '/delivery-challans/open' : null, { branchId, customerId })
  const openChallans = openChallansQ.data ?? []
  // Another customer or branch: the challan lines of the previous one go.
  useEffect(() => {
    if (isEdit) return
    if (skipChallanReset.current) { skipChallanReset.current = false; return }
    setChallanIds([])
    setLines((prev) => (prev.some((l) => l.fromChallan) ? prev.filter((l) => !l.fromChallan) : prev))
  }, [customerId, branchId])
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
    // First product for a customer who has delivery challans: their items come in too, locked.
    const waiting = !isEdit && !replaceGroupId && challanIds.length === 0 ? openChallans : []
    if (waiting.length > 0) {
      setLines((prev) => [...waiting.flatMap(linesFromChallan), ...prev, ...newLines])
      setChallanIds(waiting.map((c) => c.id))
      setNotice(`${customerOptions.find((c) => c.value === customerId)?.label ?? 'This customer'} has delivery challan ${waiting.map((c) => c.challanNumber).join(', ')}. Its items were added and are locked.`)
      setEditing(null)
      return
    }
    if (lines.length === 0 && customerId) setDetailsCollapsed(true)
    const withNew = (prev: SaleLine[]) => {
      const at = replaceGroupId ? prev.findIndex((l) => l.groupId === replaceGroupId) : -1
      if (at < 0) return [...prev, ...newLines]
      const rest = prev.filter((l) => l.groupId !== replaceGroupId)
      rest.splice(at, 0, ...newLines)
      return rest
    }
    // The same product, batch, price, discount and tax twice is one line: their quantities (and bonus) are added.
    const combined = withNew(lines)
    const next = mergeIdenticalSaleLines(combined)
    if (next.length < combined.length) setNotice('Added to the identical line already in the list')
    setLines(next)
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
    if (!branchId || !customerId || lines.length === 0 || saving) return
    setSaving(true)
    setError(null)
    // Challan lines are not sent as lines: the server adds them from their challans without taking the stock again.
    const items = lines.filter((l) => !l.fromChallan).map((l) => ({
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
      deliveryChallanIds: challanIds.length > 0 ? challanIds : undefined,
      notes: notes.trim() || undefined,
      clientOpId: opId.current,
    }
    if (queued) {
      try {
        const p = queued.payload as QueuedPayload
        await engine!.editOp(queued.opId, {
          payload: { ...p, label: `Order · ${customerOptions.find((c) => c.value === customerId)?.label ?? 'Walk-in'} · ${wholeAmount(grandTotal)}`, request: { ...p.request, body: { ...(p.request.body as object), customerId: customerId || undefined, notes: notes.trim() || undefined, items } }, meta: { lines } },
        })
        void engine?.syncNow()
        nav(backTo)
      } catch (e) {
        setError((e as Error).message)
      } finally {
        setSaving(false)
      }
      return
    }
    if (editSale) {
      try {
        await performWrite({
          label: isPendingOrder ? `Edit order ${editSale.orderNumber}` : `Edit invoice ${editSale.invoiceNumber}`, type: 'sales.update', entity: 'sales',
          request: { method: 'PATCH', path: isPendingOrder ? `/sales/orders/${editSale.id}` : `/sales/${editSale.id}`, body: { customerId: customerId || undefined, notes: notes.trim(), items } },
        })
        invalidateApi()
        nav(backTo)
      } catch (e) {
        // A 409 means a payment or return landed meanwhile (or the order was processed): go back to the list where it shows so.
        if (e instanceof ApiError && e.status === 409) {
          const db = authStore.db()
          if (isPendingOrder && db) await removeFromCachedLists(db, '/sales/orders/mine', editSale.id)
          invalidateApi()
          nav(backTo)
        }
        else setError(e instanceof ApiError ? e.message : (e as Error).message)
      } finally {
        setSaving(false)
      }
      return
    }
    try {
      const r = await performWrite({
        label: `Sale · ${customerOptions.find((c) => c.value === customerId)?.label ?? 'Walk-in'} · ${wholeAmount(grandTotal)}`,
        type: 'sales.create', entity: 'sales', clientId: opId.current, replaySafe: true,
        dependsOn: pendingCustomerOp ? [pendingCustomerOp.opId] : undefined,
        request: { method: 'POST', path: '/sales', body, idFrom: 'id' },
        meta: { lines },
      })
      invalidateApi()
      void engine?.syncNow()
      setNotice(r.status === 'queued' ? 'Saved on this device. It is sent when you are online; the server then gives it its invoice number.' : 'Sale completed.')
      // Stay on the page for the next sale, on the same branch.
      opId.current = uuidv7()
      draft.clear(); setNotes('')
      setLines([]); setChallanIds([]); setEditing(null); setCustomerId(''); setStatus('UNPAID'); setPartialAmount(''); setChoice({ customer: '', apply: false, declined: false })
    } catch (e) {
      setError(e instanceof ApiError ? e.message : (e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  // Hands the goods over without placing an order: the stock leaves, nothing is billed, and the items wait for this
  // customer's next sale. Only the lines added on this screen go into the challan (earlier challan lines stay theirs).
  const newLines = lines.filter((l) => !l.fromChallan)
  const createChallan = async () => {
    if (!branchId || !customerId || newLines.length === 0 || saving) return
    setSaving(true); setError(null)
    try {
      await performWrite({
        label: `Delivery challan · ${customerOptions.find((c) => c.value === customerId)?.label ?? ''}`, type: 'delivery-challans.create', entity: 'delivery-challans',
        request: { method: 'POST', path: '/delivery-challans', body: {
          branchId, orderBookerId: canPickBooker ? bookerId : undefined, customerId, notes: notes.trim() || undefined,
          items: newLines.map((l) => ({
            productId: l.productId, manualAllocations: l.quantity > 0 ? [{ batchId: l.batchId, quantity: l.quantity }] : [], quantity: l.quantity,
            bonusQuantity: l.bonus || undefined, bonusManualAllocations: l.bonus > 0 ? [{ batchId: l.batchId, quantity: l.bonus }] : undefined,
            unitPrice: l.unitPrice, discountPercent: l.discountPercent, taxPercent: l.taxPercent,
          })),
        } },
      })
      invalidateApi()
      setChallanPrompt(false)
      draft.clear() // the lines now live in the challan, so the draft must not bring them back
      nav('/delivery-challans')
    } catch (e) {
      setChallanPrompt(false)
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
          <h1 className="text-xl font-semibold">{queued ? 'Edit Order (not sent yet)' : isPendingOrder ? `Edit Order ${editSale!.orderNumber}` : isEdit ? `Edit Invoice ${editSale!.invoiceNumber}` : 'New Sale'}</h1>
          <p className="text-sm text-neutral-500">{queued ? 'Saved on this device; it is sent when you are online' : isPendingOrder ? 'Waiting in Process Orders; saving updates it there' : isEdit ? 'Payments and returns are blocked once money is recorded' : branchId ? `Selling from ${(record?.branches ?? []).find((b) => b.id === branchId)?.name ?? ''}` : 'Selling'}</p>
        </div>
        <Link className={btn} to={backTo}>{isEdit ? 'Cancel' : 'Back to Sales'}</Link>
      </div>
      {!online && <p role="status" className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-100">Offline: this sale is saved on the device and sent later. Stock shown is from the last time you were online.</p>}
      <DataNotice fromCache={products.fromCache} cachedAt={products.cachedAt} />
      {draft.resumed && <DraftNotice what="sale" onDiscard={discardDraft} />}
      {notice && <p role="status" className="rounded-lg bg-teal-50 p-2 text-sm text-teal-900 dark:bg-teal-900/30 dark:text-teal-100">{notice}</p>}
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      {!isAdmin(record) ? (
        // Everyone but an admin has a fixed branch and is their own Order Booker, and pays by the default method: only the customer is theirs to pick.
        <section className={sectionCls} aria-label="Customer">
          <CardTitle icon={<SectionIcon><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 4-6 8-6s8 2 8 6" /></SectionIcon>} title="Customer" open={!folded.customer} onToggle={() => fold('customer')} controls="customer-card"
            summary={customerOptions.find((c) => c.value === customerId)?.label} />
          <div id="customer-card" hidden={folded.customer} className="block text-sm"><span className="mb-1 block">Customer</span>
            {/* A customer not in the list yet is added from the picker; offline it is saved on this device and the order waits for it. */}
            <CustomerPicker value={customerId} options={pickerOptions} onChange={setCustomerId} emptyLabel={hideWalkIn ? 'Select a customer' : 'Walk-in (no customer)'} disabled={!branchId} onCreate={!isEdit && branchId ? () => setAddingCustomer(true) : undefined} />
          </div>
        </section>
      ) : (
      <section className={sectionCls} aria-label="Sale information">
        <button type="button" className="flex min-h-11 w-full items-center gap-3 text-left" aria-expanded={!detailsCollapsed} aria-controls="sale-details" onClick={() => setDetailsCollapsed((c) => !c)}>
          <SectionIcon><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 4-6 8-6s8 2 8 6" /></SectionIcon>
          <span className="min-w-0 flex-1"><b className="text-base">Sale Information</b>{detailsCollapsed && <span className="block truncate text-xs text-neutral-500">{customerOptions.find((c) => c.value === customerId)?.label ?? 'Walk-in'} · {bookerName}</span>}</span>
          <span aria-hidden className="text-neutral-500">{detailsCollapsed ? '⌄' : '⌃'}</span>
        </button>
      <div id="sale-details" hidden={detailsCollapsed} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="block text-sm"><span className="mb-1 block">Customer</span>
          <CustomerPicker value={customerId} options={pickerOptions} onChange={(id) => { setCustomerId(id); if (id) setDetailsCollapsed(true) }} emptyLabel="Walk-in (no customer)" disabled={!branchId} onCreate={!isEdit && branchId ? () => setAddingCustomer(true) : undefined} />
          {customerId && <span className="mt-1 block text-xs text-neutral-500">Previous balance {wholeAmount((customers.data ?? []).find((c) => c.id === customerId)?.outstandingBalance ?? 0)} · Advance {wholeAmount(advBalance)}</span>}
        </div>
        <label className="block text-sm">Branch *
          {bc.lockedBranchId || isEdit ? (
            <input className={inputCls} readOnly disabled value={(record?.branches ?? []).find((b) => b.id === branchId)?.name ?? ''} />
          ) : (
            <Select className={inputCls} aria-label="Branch" value={branchId} onChange={(e) => changeBranch(e.target.value)}>
              <option value="">Select branch</option>
              {bc.active.map((b) => <option key={b.id} value={b.id}>{b.isMain ? `${b.name} (Main)` : b.name}</option>)}
            </Select>
          )}
        </label>
        <label className="block text-sm">Order Booker
          {canPickBooker && !isEdit ? (
            <Select className={inputCls} aria-label="Order Booker" value={bookerId} onChange={(e) => setPickedBooker(e.target.value)}>
              {(bookers.data ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              {!(bookers.data ?? []).some((o) => o.id === bookerId) && <option value={bookerId}>{bookerName}</option>}
            </Select>
          ) : (
            <input className={inputCls} readOnly disabled value={bookerName} />
          )}
        </label>
      </div>
      </section>
      )}

      <section className={sectionCls} aria-label="Add products">
        <CardTitle icon={<SectionIcon><path d="M21 8l-9-5-9 5 9 5 9-5z" /><path d="M3 8v8l9 5 9-5V8" /><path d="M12 13v8" /></SectionIcon>} title="Add Products" open={!folded.add} onToggle={() => fold('add')} controls="add-products-card" />
        <div id="add-products-card" hidden={folded.add}>
        <EntryRow
          key={`${editing?.groupId ?? 'new'}-${lines.length === 0 ? 'empty' : 'lines'}-${notice ?? ''}`}
          products={products.data ?? []} productsLoading={products.loading && !products.data} branchId={branchId} customerId={customerId && !pendingCustomerOp ? customerId : ''}
          lines={lines} restore={restoreByBatch} editing={editing} canViewPrices={canViewPrices} admin={isAdmin(record)} onCommit={onCommit} onCancelEdit={() => setEditing(null)}
        />
        </div>
      </section>

      <div className="space-y-2">
        <button type="button" className="flex w-full items-center gap-3 rounded-2xl bg-teal-50 p-3 text-left dark:bg-teal-900/20" aria-haspopup="dialog" disabled={lines.length === 0} onClick={() => setShowLines(true)}>
          <SectionIcon><path d="M8 6h13M8 12h13M8 18h13" /><path d="M3 6h.01M3 12h.01M3 18h.01" /></SectionIcon>
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">Added Products</h2>
            {lines.length === 0 && <p className="text-xs text-neutral-500">Search and add products to your sale.</p>}
          </div>
          <span role="status" aria-label="Item count" className="shrink-0 text-sm font-medium text-teal-700 dark:text-teal-300">{lines.length} {lines.length === 1 ? 'item' : 'items'}</span>
          {lines.length > 0 && <span aria-hidden className="text-neutral-400">›</span>}
        </button>
        {showLines && (
          <div role="dialog" aria-modal="true" aria-label="Items in this order" className="fixed inset-0 z-50 flex flex-col bg-neutral-50 dark:bg-neutral-950">
            <div className="flex items-center gap-3 bg-ink-navy px-4 py-3 text-white">
              <button type="button" className="min-h-9 rounded-lg border border-white/25 px-3 text-sm" onClick={() => setShowLines(false)}>‹ Back</button>
              <h2 className="flex-1 text-base font-semibold">Items in this order</h2>
              <span className="text-sm text-slate-300">{lines.length} {lines.length === 1 ? 'item' : 'items'}</span>
            </div>
            <div className="mx-auto w-full max-w-3xl flex-1 overflow-y-auto p-4">
          <ul className="space-y-2" aria-label="Sale lines">
          {lines.map((l, i) => (
            <li key={l.key} className={`flex items-center justify-between gap-2 rounded-lg border border-neutral-300 p-2 text-sm dark:border-neutral-700 ${editing?.groupId === l.groupId ? 'border-teal-600' : ''}`} data-testid={`line-${i}`}>
              <span aria-hidden className="w-6 shrink-0 text-right text-xs tabular-nums text-neutral-500">{i + 1}</span>
              <button className="min-w-0 flex-1 text-left" disabled={l.fromChallan} onClick={() => { setShowLines(false); onEdit(l) }}>
                <span className="font-medium">{l.productName}{l.fromChallan && <span className="ml-2 rounded-full border border-neutral-300 px-2 text-xs font-normal" title={`From delivery challan ${l.challanNumber ?? ''}`}>DC</span>}</span>
                <span className="block text-xs text-neutral-500">Batch {l.batchNumber} · <b className="font-semibold text-neutral-900 dark:text-neutral-100">{l.quantity}{l.bonus ? ` + ${l.bonus} free` : ''} × {moneyAmount(l.unitPrice)}</b>{l.discountPercent ? ` · −${l.discountPercent}%` : ''}{l.taxPercent ? ` · +${l.taxPercent}% tax` : ''}</span>
              </button>
              <span className="tabular-nums">{moneyAmount(lineTotal(l))}</span>
              {!l.fromChallan && <button className={`${btn} text-red-700 dark:text-red-400`} aria-label={`Remove ${l.productName}`} onClick={() => setLines((p) => p.filter((x) => x.key !== l.key))}>✕</button>}
            </li>
          ))}
        </ul>
            </div>
            <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-3 border-t border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900">
              <p className="text-sm text-neutral-500">Total <b className="ml-1 text-lg text-neutral-900 tabular-nums dark:text-neutral-100">{moneyAmount(lines.reduce((n, l) => n + lineTotal(l), 0))}</b></p>
              <button type="button" className={btnPrimary} onClick={() => setShowLines(false)}>Done</button>
            </div>
          </div>
        )}
        {challanIds.length === 0 && openChallans.length > 0 && (
          <p role="status" className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-100">
            {customerOptions.find((c) => c.value === customerId)?.label ?? 'This customer'} has delivery challan {openChallans.map((c) => c.challanNumber).join(', ')}. Its items are added, locked, when you enter the first product.
          </p>
        )}
        <p className="hidden text-xs text-neutral-500 sm:block">Each line defaults to the nearest-expiry batch; a quantity beyond that batch's stock splits into the next batches. Press Enter in Tax % to add the line, Esc to clear the entry row.</p>
      </div>

      {advOffered && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-teal-600/40 bg-teal-50 p-3 text-sm dark:bg-teal-900/20">
          <p>
            This customer has <b className="tabular-nums">{moneyAmount(advBalance)}</b> advance.{' '}
            {applyAdvance ? <><b className="tabular-nums">{wholeAmount(advUsed)}</b> will be paid from it{advBalance - advUsed > 0.005 && <> and <b className="tabular-nums">{moneyAmount(advBalance - advUsed)}</b> stays as advance</>}.</> : 'Do you want to adjust it in this invoice?'}
          </p>
          <button className={applyAdvance ? btn : btnPrimary} onClick={() => setApplyAdvance((v) => !v)}>{applyAdvance ? "Don't apply" : 'Apply advance'}</button>
        </div>
      )}

      <section className={sectionCls} aria-label="Payment information">
        <CardTitle icon={<SectionIcon><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 10h18" /></SectionIcon>} title="Payment Information" open={!folded.pay} onToggle={() => fold('pay')} controls="payment-card" />
        <div id="payment-card" hidden={folded.pay} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          {/* Payment status and Amount paid are for admins; everyone else books the order unpaid (as on the web). */}
          {isEdit && isAdmin(record) && <p className="col-span-2 text-sm text-neutral-500">{isPendingOrder ? 'Payment is recorded once the order is processed.' : 'Unpaid invoice: payment is recorded separately after saving.'}</p>}
          {isAdmin(record) && !isEdit && <>
          <label className="block text-sm">Payment method
            <Select className={inputCls} value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
              {PAYMENT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </Select>
          </label>
          <label className="block text-sm">Payment status
            <Select className={inputCls} value={status} disabled={walkIn} onChange={(e) => setStatus(e.target.value as PaymentStatus)}>
              <option value="UNPAID">Unpaid</option><option value="PARTIAL">Partial</option><option value="PAID">Paid</option>
            </Select>
          </label>
          <label className="block text-sm">Amount paid
            <input className={inputCls} type="number" step="1" min={0} value={amountPaid} readOnly={status !== 'PARTIAL'} onChange={(e) => setPartialAmount(e.target.value)} />
          </label>
          </>}
          <label className="col-span-2 block text-sm">Remarks
            <input className={inputCls} placeholder="Optional" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </label>
        </div>
        </div>
        <div className="border-t border-neutral-200 pt-3 text-right dark:border-neutral-800">
          <p className="text-xs text-neutral-500">Grand total</p>
          <p className="text-2xl font-semibold tabular-nums" data-testid="grand-total">{wholeAmount(grandTotal)}</p>
          {!online && <p className="text-xs text-neutral-500">Estimate; the server calculates the final amount.</p>}
        </div>
      </section>

      <div id="sale-actions" className="flex justify-end gap-2">
        <button className={btn} onClick={() => { draft.clear(); nav(backTo) }}>Cancel</button>
        {!isEdit && can(record, 'delivery_challan:create') && (
          <button className={btn} disabled={saving || !branchId || !customerId || !!pendingCustomerOp || newLines.length === 0} title={!customerId ? 'Choose a customer first' : !online ? 'Needs a connection' : undefined} onClick={() => setChallanPrompt(true)}>Delivery Challan</button>
        )}
        <button className={btnPrimary} disabled={saving || !branchId || !customerId || lines.length === 0} onClick={complete}>{saving ? (isEdit ? 'Saving…' : 'Selling…') : isEdit ? 'Save Changes' : 'Complete Sale'}</button>
      </div>

      {challanPrompt && (
        <Modal title="Create delivery challan?" onClose={() => !saving && setChallanPrompt(false)} footer={<>
          <button className={btn} disabled={saving} onClick={() => setChallanPrompt(false)}>No</button>
          <button className={btnPrimary} disabled={saving} onClick={() => void createChallan()}>{saving ? 'Creating…' : 'Yes, create challan'}</button>
        </>}>
          <p className="text-sm">{newLines.length} line{newLines.length === 1 ? '' : 's'} for {customerOptions.find((c) => c.value === customerId)?.label ?? 'this customer'} will leave stock now. No order or invoice is made and nothing is charged. The items are added to this customer&apos;s next sale.</p>
        </Modal>
      )}

      {advancePrompt && (
        <Modal title="Apply customer advance?" onClose={() => setAdvancePrompt(false)} footer={<>
          <button className={btn} onClick={() => { setAdvancePrompt(false); setAdvanceDeclined(true); void submit(false) }}>No, keep unpaid</button>
          <button className={btnPrimary} onClick={() => { setAdvancePrompt(false); setApplyAdvance(true); void submit(true) }}>Apply advance</button>
        </>}>
          <p className="text-sm">This customer has <b className="tabular-nums">{moneyAmount(advBalance)}</b> advance. Apply <b className="tabular-nums">{moneyAmount(advOffer)}</b> to this invoice?</p>
        </Modal>
      )}

      {addingCustomer && (
        <CustomerFormDialog
          editing={null}
          branchId={branchId || undefined}
          onClose={() => setAddingCustomer(false)}
          onSaved={(id) => {
            setAddingCustomer(false)
            invalidateApi()
            if (id) setCustomerId(id)
          }}
        />
      )}
    </section>
  )
}

const iconCls = 'size-5'
/** Round teal badge that leads each section card. */
function SectionIcon({ children }: { children: React.ReactNode }) {
  return <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full bg-teal-700 text-white"><svg viewBox="0 0 24 24" className={iconCls} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{children}</svg></span>
}
/** A card heading that folds the card's body away; `summary` is what the folded card still shows. */
function CardTitle({ icon, title, open, onToggle, controls, summary }: { icon: React.ReactNode; title: string; open: boolean; onToggle: () => void; controls: string; summary?: string }) {
  return (
    <h2 className="text-base font-semibold">
      <button type="button" className="flex min-h-11 w-full items-center gap-3 text-left" aria-expanded={open} aria-controls={controls} onClick={onToggle}>
        {icon}
        <span className="min-w-0 flex-1">{title}{!open && summary && <span className="block truncate text-xs font-normal text-neutral-500">{summary}</span>}</span>
        <span aria-hidden className="text-neutral-500">{open ? '⌃' : '⌄'}</span>
      </button>
    </h2>
  )
}
const sectionCls = 'space-y-3 rounded-2xl border border-neutral-200 bg-white p-3 shadow-sm dark:border-neutral-800 dark:bg-neutral-900'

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
  products, productsLoading, branchId, customerId, lines, restore, editing, canViewPrices, admin, onCommit, onCancelEdit,
}: {
  products: ProductRow[]; productsLoading: boolean; branchId: string; customerId: string; lines: SaleLine[]; restore: Map<string, number>
  editing: { groupId: string; serial: number; draft: EntryDraft } | null; canViewPrices: boolean; admin: boolean
  onCommit: (lines: SaleLine[], replaceGroupId: string | null) => void; onCancelEdit: () => void
}) {
  const [draft, setDraft] = useState<EntryDraft>(editing?.draft ?? EMPTY_DRAFT)
  const [priceTouched, setPriceTouched] = useState(!!editing) // a typed price is never overwritten by auto-fill
  const [attempted, setAttempted] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  // The cursor goes back to the search box without opening its product list; typing or a click opens it.
  const focusSearch = () => requestAnimationFrame(() => {
    const input = root.current?.querySelector<HTMLInputElement>('input[role="combobox"]')
    if (!input) return
    if (document.activeElement !== input) input.dataset.quietFocus = '1'
    input.focus()
  })
  // The first line remounts this row, so it takes the cursor back when it appears after one has been added.
  useEffect(() => { if (lines.length > 0 && !editing) focusSearch() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const product = products.find((p) => p.id === draft.productId)
  // In-stock count beside each product in the list (expired batches left out); products with no batches are at 0.
  // Without stock access (or while loading) the capsule is left off.
  const rollup = useApiQuery<{ productId: string; quantity: number }[]>('/inventory/stock-counts', { branchId }, { branch: branchId || null })
  const stockOf = useMemo(() => new Map((rollup.data ?? []).map((r) => [r.productId, r.quantity])), [rollup.data])
  const stockListed = rollup.data !== undefined
  const batches = useProductBatches(draft.productId || null, branchId || null)
  const available = useMemo(
    () => withRemainingStock(eligibleBatches((batches.data ?? []).map((b) => (restore.has(b.id) ? { ...b, quantity: b.quantity + (restore.get(b.id) ?? 0) } : b))), usedByBatch(lines, editing?.groupId)),
    [batches.data, lines, editing?.groupId, restore],
  )
  const batchId = available.some((b) => b.id === draft.batchId) ? draft.batchId : (available[0]?.id ?? '')
  const last = useApiQuery<LastPrice[]>(customerId && draft.productId ? '/sales/last-price' : null, { customerId, productIds: draft.productId, branchId })
  const lastRow = (last.data ?? []).find((r) => r.productId === draft.productId)
  // The unit price always starts at TP. What the customer paid last time is shown under the field, never put in it.
  // The sale rate of the branch: Highest TP (default) or Batch Wise (each batch at its own TP / CP / DP).
  const branchList = useApiQuery<ConfigBranch[]>('/branches')
  const rateMode: SaleRateMode = (branchList.data ?? []).find((b) => b.id === branchId)?.saleRateMode ?? 'HIGHEST_TP'
  const selectedBatch = available.find((b) => b.id === batchId)
  const priceForBatch = (batch?: Batch) => saleRate(rateMode, batch, available, product?.tp ?? 0)
  const unitPrice = priceTouched || !draft.productId ? draft.unitPrice : String(priceForBatch(selectedBatch))
  const costNow = saleCost(rateMode, selectedBatch, product?.cp ?? 0)
  const stockKnown = !!draft.productId && !batches.loading && batches.data !== undefined

  const errors = validateEntry(draft, { unitPrice, cp: costNow, hasProduct: !!product, available, stockKnown, isAdmin: admin, canViewPrices })
  const floorError = !!product && belowFloor(unitPrice, draft.discountPercent, costNow, admin) ? errors.unitPrice : undefined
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
        quantity, bonus, unitPrice: keepTyped ? entered : priceForBatch(batch),
        discountPercent: draft.discountPercent === '' ? undefined : Number(draft.discountPercent),
        taxPercent: draft.taxPercent === '' ? undefined : Number(draft.taxPercent),
      })),
      editing?.groupId ?? null,
    )
    setDraft(EMPTY_DRAFT); setPriceTouched(false); setAttempted(false)
    // Ready for the next product: the booker adds 40-50 in a row, so the search box takes the cursor back.
    focusSearch()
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
    <div ref={root} role="group" aria-label="New line item" className="space-y-2" onKeyDown={(e) => { if (e.key === 'Escape') clear() }}>
      {editing && <p className="text-xs text-teal-700 dark:text-teal-300">Editing line {editing.serial}. Press Enter on Tax % to update, Esc to cancel.</p>}
      <div>
        <SearchSelect
          label="Product" value={draft.productId} placeholder={productsLoading ? 'Loading products…' : 'Search product or generic name'} disabled={!branchId}
          options={products.filter((p) => p.status !== 'DISCONTINUED' || p.id === draft.productId).map((p) => ({ value: p.id, label: p.name, pack: formatPacking(p.packing), hint: p.genericName, badge: stockListed ? Math.max(stockOf.get(p.id) ?? 0, 0) : undefined }))} hintSearchLabel="Search by generic name"
          onChange={(id) => { set({ productId: id, batchId: '', unitPrice: '' }); setPriceTouched(false) }}
        />
        {err('product')}
        {product && (
          <div className="mt-2 flex items-start justify-between gap-2 rounded-xl bg-neutral-50 px-3 py-2 dark:bg-neutral-900">
            <div className="min-w-0"><p className="truncate text-sm font-semibold">{product.name}{product.packing ? <span className="font-normal text-neutral-500"> · {formatPacking(product.packing)}</span> : null}</p>{product.genericName && <p className="truncate text-xs text-neutral-500">Generic: {product.genericName}</p>}</div>
            {stockKnown && <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${available.reduce((n, b) => n + b.quantity, 0) > 0 ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' : 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300'}`}>{available.reduce((n, b) => n + b.quantity, 0)} in stock</span>}
          </div>
        )}
        {product && canViewPrices && <p className="mt-1 text-xs font-semibold leading-tight">TP {priceAmount(priceForBatch(selectedBatch))} · CP {priceAmount(costNow)} · DP {priceAmount(dealerPriceFromCp(costNow))}{product.rp !== undefined ? ` · RP ${moneyAmount(product.rp)}` : ''}</p>}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {/* One choice, two views: picking a batch picks its expiry and the other way round. */}
        <BadgeSelect label="Batch #" value={batchId} disabled={!draft.productId || available.length === 0} placeholder={draft.productId ? 'No stock' : 'Auto (FEFO)'}
          options={available.map((b) => ({ value: b.id, label: b.batchNumber, badge: b.quantity }))} onChange={(id) => set({ batchId: id })} />
        <BadgeSelect label="Expiry" value={batchId} disabled={!draft.productId || available.length === 0} placeholder="Auto (FEFO)"
          options={available.map((b) => ({ value: b.id, label: new Date(b.expiryDate).toLocaleDateString('en-GB') }))} onChange={(id) => set({ batchId: id })} />
      </div>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        {num('Qty', 'quantity')}
        {num('Bonus', 'bonusQuantity')}
        {num('Unit price', 'unitPrice', unitPrice, (v) => { set({ unitPrice: v }); setPriceTouched(true) })}
        {num('Disc %', 'discountPercent')}
        {num('Tax %', 'taxPercent')}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm">Total <b className="tabular-nums" data-testid="line-preview">{moneyAmount(preview)}</b></p>
        <div className="flex gap-2">
          {(editing || draft.productId) && <button className={btn} onClick={clear}>{editing ? 'Cancel edit' : 'Clear'}</button>}
          <button className={btnPrimary} onClick={commit}>{editing ? 'Update line' : 'Add line'}</button>
        </div>
      </div>
    </div>
  )
}
