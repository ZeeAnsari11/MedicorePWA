import { useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { uuidv7 } from '@/sync/ids'
import { ApiError } from '@/api/client'
import { useAuth } from '@/auth/auth-store'
import { DataNotice } from '@/components/ui/DataNotice'
import { btn, btnPrimary, cardCls, inputCls, Modal } from '@/components/ui/Modal'
import { SearchSelect } from '@/components/ui/SearchSelect'
import { useOnline } from '@/hooks/useOnline'
import { moneyAmount, priceAmount, roundPrice, wholeAmount } from '@/lib/money'
import { DraftNotice } from '@/components/ui/DraftNotice'
import { useDialogDraft } from '@/lib/form-draft'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import type { PaymentStatus } from '../sales/api'
import type { ProductRow, VendorProductRow } from '../products/api'
import { useBranchChoice } from '../shared/branch'
import type { Vendor } from '../vendors/VendorsPage'
import type { Purchase } from './api'
import {
  branchCpPercent, buildPriceRows, cpPercentFor, cpTpPercent, editProblem, EMPTY_DRAFT, isBatchMove, linesFromPurchase, lineTotal, mergeIdenticalLines, priceHint, todayIso, validateEntry,
  type EntryDraft, type PriceChangeRow, type PurchaseLine,
} from './lines'
import { Select } from '@/components/ui/Select'
import { formatPacking } from '@/lib/packing'

let seq = 0
const money = moneyAmount
type BranchCfg = { id: string; cpPercentEnabled?: boolean; cpPercent?: number }
type PriceChange = { productName: string; oldPurchasePrice: number; newPurchasePrice: number }

/** New Purchase: the web app's screen and rules. Receiving and editing work offline (queued; the API applies each queued request once). */
export default function NewPurchasePage({ editPurchase }: { editPurchase?: Purchase } = {}) {
  const nav = useNavigate()
  const isEdit = !!editPurchase
  const { record } = useAuth()
  const online = useOnline()
  const bc = useBranchChoice()

  // The purchase's branch is the form's own field: locked for branch users, the main branch by default for admins.
  const [picked, setPicked] = useState(editPurchase?.branchId ?? '')
  const main = (record?.branches ?? []).find((b) => b.isMain && b.isActive) ?? bc.active[0]
  const branchId = editPurchase?.branchId ?? bc.lockedBranchId ?? (picked || main?.id || '')
  const branchScope = branchId || null

  const branches = useApiQuery<BranchCfg[]>('/branches')
  const vendors = useApiQuery<Vendor[]>('/vendors', undefined, { branch: branchScope })
  const products = useApiQuery<ProductRow[]>('/products', undefined, { branch: branchScope })

  const [vendorId, setVendorId] = useState(editPurchase?.vendorId ?? '')
  const [invoiceNo, setInvoiceNo] = useState(editPurchase?.vendorInvoiceNumber ?? '')
  const [date, setDate] = useState((editPurchase?.purchaseDate ?? todayIso()).slice(0, 10))
  const [rateBasis, setRateBasis] = useState<'TP' | 'CP'>(editPurchase?.rateBasis ?? 'TP')
  // CP/TP: both rates are typed on each line and the percentage between them is worked out (sent as a TP-rate line with that Disc %).
  const [bothRates, setBothRates] = useState(editPurchase?.cpTpEntry ?? false)
  const [status, setStatus] = useState<PaymentStatus>('UNPAID')
  const [partialAmount, setPartialAmount] = useState('')
  const [lines, setLines] = useState<PurchaseLine[]>(() => (editPurchase ? linesFromPurchase(editPurchase.items) : []))
  const [pendingMove, setPendingMove] = useState(false)
  const [draft, setDraft] = useState<EntryDraft>(EMPTY_DRAFT)
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [attempted, setAttempted] = useState(false)
  const [confirmNoCp, setConfirmNoCp] = useState(false)
  const [pendingVendor, setPendingVendor] = useState<string | null>(null)
  const [priceRows, setPriceRows] = useState<PriceChangeRow[] | null>(null)
  const [advancePrompt, setAdvancePrompt] = useState<{ priceUpdates?: { productId: string; updatePrices: boolean }[] } | null>(null)
  const [choice, setChoice] = useState<{ vendor: string; apply: boolean; declined: boolean }>({ vendor: '', apply: false, declined: false })
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const opId = useRef(uuidv7()) // one id per purchase: a double tap or a retry cannot receive the stock twice
  // An unfinished new purchase is kept as a draft: leave for another menu and come back to find it as it was (entry row excluded).
  const savedDraft = useDialogDraft('purchase', !editPurchase, { picked, vendorId, invoiceNo, date, rateBasis, bothRates, status, partialAmount, lines },
    (d) => { setPicked(d.picked); setVendorId(d.vendorId); setInvoiceNo(d.invoiceNo); setDate(d.date); setRateBasis(d.rateBasis); setBothRates(d.bothRates ?? false); setStatus(d.status); setPartialAmount(d.partialAmount); setLines(d.lines) },
    (d) => d.lines.length === 0 && !d.vendorId && !d.invoiceNo.trim())
  const discardDraft = () => { savedDraft.clear(); setPicked(''); setVendorId(''); setInvoiceNo(''); setDate(todayIso()); setRateBasis('TP'); setBothRates(false); setStatus('UNPAID'); setPartialAmount(''); setLines([]); clearEntry() }

  // Only products linked (and active) for the selected vendor can be received.
  const links = useApiQuery<VendorProductRow[]>(vendorId ? '/vendor-products' : null, { vendorId }, { branch: branchScope })
  const activeLinks = useMemo(() => (links.data ?? []).filter((l) => l.isActive), [links.data])
  const scoped = useMemo(() => { const ids = new Set(activeLinks.map((l) => l.productId)); return (products.data ?? []).filter((p) => ids.has(p.id)) }, [activeLinks, products.data])
  const productOptions = scoped.map((p) => ({ value: p.id, label: p.name, pack: formatPacking(p.packing), hint: p.genericName }))
  const vendorOptions = (vendors.data ?? []).filter((v) => v.isActive).map((v) => ({ value: v.id, label: v.company, hint: v.contactPhone }))

  const branchPct = branchCpPercent((branches.data ?? []).find((b) => b.id === branchId))
  const derivedPct = bothRates ? cpTpPercent(Number(draft.purchasePrice), Number(draft.costRate)) : undefined
  const cpPct = bothRates ? (derivedPct ?? 0) : cpPercentFor(rateBasis, draft.discountPercent, branchPct)
  const errors = validateEntry(draft, undefined, bothRates)
  // The bill total is a whole amount; the lines keep their decimals.
  const grandTotal = Math.round(lines.reduce((s, l) => s + lineTotal(l), 0))
  const amountPaid = status === 'PAID' ? String(grandTotal) : status === 'UNPAID' ? '0' : partialAmount

  const lastPrice = useApiQuery<{ productId: string; price: number | null }[]>(vendorId && draft.productId ? '/purchases/last-price' : null, { vendorId, productIds: draft.productId, branchId }, { branch: branchScope })
  const last = lastPrice.data?.find((r) => r.productId === draft.productId)?.price

  // An advance paid to this vendor can pay this bill; the user is always asked (online only; the server decides how much).
  const advance = useApiQuery<{ advanceBalance: number }>(!isEdit && vendorId && branchId ? `/purchases/vendor-advance/${vendorId}` : null, { branchId }, { branch: branchScope })
  const mine = choice.vendor === vendorId
  const applyAdvance = mine && choice.apply
  const advanceDeclined = mine && choice.declined
  const advBalance = advance.data?.advanceBalance ?? 0
  const advOffer = Math.min(advBalance, grandTotal)
  const advOffered = !isEdit && online && advBalance > 0.005 && advOffer > 0.005

  const set = (patch: Partial<EntryDraft>) => setDraft((d) => ({ ...d, ...patch }))
  const clearEntry = () => { setDraft(EMPTY_DRAFT); setAttempted(false); setEditingKey(null); setConfirmNoCp(false) }

  const pickProduct = (productId: string) => {
    const p = scoped.find((x) => x.id === productId)
    // The one price on a purchase line is the product's TP or CP, by what the purchase's rate is.
    // A product with no price yet leaves the box empty (0 shows only as the placeholder).
    set({ productId, purchasePrice: String((bothRates ? p?.tp : rateBasis === 'CP' ? p?.cp : p?.tp) || ''), costRate: bothRates && p?.cp ? String(p.cp) : '' })
  }

  const changeVendor = (v: string) => {
    if (v === vendorId) return
    if (lines.length > 0) return setPendingVendor(v)
    setVendorId(v)
  }
  const changeBranch = (b: string) => {
    if (b === branchId) return
    setPicked(b); setVendorId(''); setLines([]); clearEntry()
  }

  const commit = (confirmed = false) => {
    setAttempted(true)
    if (Object.keys(errors).length > 0) return
    if (!confirmed && !bothRates && cpPct <= 0) return setConfirmNoCp(true)
    setConfirmNoCp(false)
    const line: PurchaseLine = {
      key: `purchase-line-${++seq}`,
      productId: draft.productId,
      productName: scoped.find((p) => p.id === draft.productId)?.name ?? '',
      batchNumber: draft.batchNumber.trim(),
      expiryDate: draft.expiryDate,
      quantity: Number(draft.quantity),
      bonusQuantity: Number(draft.bonusQuantity) > 0 ? Number(draft.bonusQuantity) : undefined,
      purchasePrice: Number(draft.purchasePrice),
      // There is no separate sale price any more: the batch's selling price is the rate (TP) entered.
      sellingPrice: Number(draft.purchasePrice),
      // A TP-rate line with no Disc % carries the branch's percentage: it comes off the total as well as making the CP.
      discountPercent: bothRates ? derivedPct : rateBasis === 'TP' ? (cpPct > 0 ? cpPct : undefined) : draft.discountPercent === '' ? undefined : Number(draft.discountPercent),
      taxPercent: draft.taxPercent === '' ? undefined : Number(draft.taxPercent),
    }
    // The edited line keeps what ties it to its current batch (unless the product itself changed).
    const withSource = (old: PurchaseLine): PurchaseLine => (old.productId === line.productId ? { ...line, sourceBatchId: old.sourceBatchId, sourceBatchNumber: old.sourceBatchNumber, sourceQuantity: old.sourceQuantity, soldQuantity: old.soldQuantity } : line)
    const next = editingKey && lines.some((l) => l.key === editingKey) ? lines.map((l) => (l.key === editingKey ? withSource(l) : l)) : [...lines, line]
    const merged = mergeIdenticalLines(next.map((l) => ({ ...l })))
    if (merged.length < next.length) setNotice('Added to the identical line already in the list')
    setLines(merged)
    clearEntry()
  }

  const editLine = (l: PurchaseLine) => {
    setEditingKey(l.key)
    setDraft({
      productId: l.productId, batchNumber: l.batchNumber, expiryDate: l.expiryDate, quantity: String(l.quantity),
      bonusQuantity: l.bonusQuantity ? String(l.bonusQuantity) : '', purchasePrice: String(l.purchasePrice),
      discountPercent: l.discountPercent === undefined ? '' : String(l.discountPercent), taxPercent: l.taxPercent === undefined ? '' : String(l.taxPercent),
      costRate: bothRates ? String(roundPrice(l.purchasePrice * (1 - (l.discountPercent ?? 0) / 100))) : '',
    })
  }

  const submit = async (priceUpdates?: { productId: string; updatePrices: boolean }[], applyOverride?: boolean) => {
    if (!branchId || lines.length === 0 || saving) return
    // Ask before posting: an advance already paid to this vendor should not be skipped by accident.
    if (applyOverride === undefined && advOffered && !applyAdvance && !advanceDeclined) return setAdvancePrompt({ priceUpdates })
    const useAdvance = (applyOverride ?? applyAdvance) && advOffered
    setSaving(true)
    setError(null)
    try {
      const r = await performWrite<Purchase & { priceChanges?: PriceChange[] }>({
        label: `Purchase · ${vendorOptions.find((v) => v.value === vendorId)?.label ?? ''} · ${wholeAmount(grandTotal)}`,
        type: 'purchases.create', entity: 'purchases', clientId: opId.current, replaySafe: true,
        request: {
          method: 'POST', path: '/purchases',
          body: {
            branchId, rateBasis, cpTpEntry: bothRates, vendorId, vendorInvoiceNumber: invoiceNo.trim() || undefined, purchaseDate: date,
            paymentStatus: status, amountPaid: Number(amountPaid) || 0, applyAdvance: useAdvance ? true : undefined, priceUpdates, clientOpId: opId.current,
            items: lines.map((l) => ({
              productId: l.productId, batchNumber: l.batchNumber, expiryDate: l.expiryDate, quantity: l.quantity, bonusQuantity: l.bonusQuantity,
              purchasePrice: l.purchasePrice, sellingPrice: l.sellingPrice, discountPercent: l.discountPercent, taxPercent: l.taxPercent,
            })),
          },
        },
      })
      invalidateApi()
      savedDraft.clear()
      opId.current = uuidv7() // the next purchase is a new request
      const created = r.status === 'done' ? r.data : undefined
      setNotice(r.status === 'queued' ? 'Purchase saved on this device. It is received when you are back online.' : `Purchase ${created?.purchaseNumber ?? ''} received.`)
      // Stay on the page for the next purchase, at the same branch.
      setLines([]); setVendorId(''); setInvoiceNo(''); setDate(todayIso()); setStatus('UNPAID'); setPartialAmount(''); clearEntry()
      setChoice({ vendor: '', apply: false, declined: false })
    } catch (e) {
      setError(e instanceof ApiError ? e.message : (e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const saveEdit = async () => {
    if (!editPurchase || saving) return
    setSaving(true)
    setError(null)
    try {
      await performWrite({
        label: `Edit purchase ${editPurchase.purchaseNumber}`, type: 'purchases.update', entity: 'purchases',
        request: {
          method: 'PATCH', path: `/purchases/${editPurchase.id}`,
          body: {
            rateBasis, cpTpEntry: bothRates, vendorId, vendorInvoiceNumber: invoiceNo.trim() || undefined, purchaseDate: date,
            items: lines.map((l) => ({
              productId: l.productId, batchNumber: l.batchNumber, expiryDate: l.expiryDate, quantity: l.quantity, bonusQuantity: l.bonusQuantity,
              purchasePrice: l.purchasePrice, sellingPrice: l.sellingPrice, discountPercent: l.discountPercent, taxPercent: l.taxPercent, sourceBatchId: l.sourceBatchId,
            })),
          },
        },
      })
      invalidateApi()
      nav('/purchases')
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : (e as Error).message
      setError(msg)
      // A locked purchase (a payment landed meanwhile) goes back to the list; a batch conflict keeps the form so it can be fixed.
      if (e instanceof ApiError && e.status === 409 && /locked/i.test(e.message)) nav('/purchases')
    } finally {
      setSaving(false)
    }
  }

  const complete = () => {
    if (!vendorId) return setError('Select a vendor before receiving this purchase.')
    setError(null)
    if (isEdit) {
      const problem = editProblem(lines)
      if (problem) return setError(problem)
      // Moving part of a batch needs the user's acknowledgement first.
      if (lines.some(isBatchMove)) return setPendingMove(true)
      return void saveEdit()
    }
    const rows = buildPriceRows(lines, products.data ?? [], rateBasis, branchPct)
    if (rows.length > 0) return setPriceRows(rows)
    void submit()
  }

  const err = (k: keyof EntryDraft) => attempted && errors[k]
  const hint = priceHint(rateBasis, Number(draft.purchasePrice), cpPct)

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">{isEdit ? `Edit ${editPurchase!.purchaseNumber}` : 'New Purchase'}</h1>
          <p className="text-sm text-neutral-500">{isEdit ? `${(record?.branches ?? []).find((b) => b.id === branchId)?.name ?? ''} · editable until a return exists (a paid one only when an admin may, per Configurations)` : branchId ? `Receiving into ${(record?.branches ?? []).find((b) => b.id === branchId)?.name ?? ''}` : 'Receiving stock'}</p>
        </div>
        <Link className={btn} to="/purchases">{isEdit ? 'Cancel' : 'Back to Purchases'}</Link>
      </div>
      {!online && <p role="status" className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-100">{isEdit ? 'You are offline. The change is saved on this device and applied when you are back online (the server then checks stock).' : 'You are offline. The purchase is saved on this device and received when you are back online.'}</p>}
      <DataNotice fromCache={products.fromCache} cachedAt={products.cachedAt} />
      {savedDraft.resumed && <DraftNotice what="purchase" onDiscard={discardDraft} />}
      {notice && <p role="status" className="rounded-lg bg-teal-50 p-2 text-sm text-teal-900 dark:bg-teal-900/30 dark:text-teal-100">{notice}</p>}
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
        <label className="block text-sm">Vendor *
          <SearchSelect label="Vendor" value={vendorId} options={vendorOptions} onChange={changeVendor} emptyLabel="Select vendor" disabled={!branchId} />
        </label>
        <label className="block text-sm">Vendor invoice #
          <input className={inputCls} value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} />
        </label>
        <label className="block text-sm">Date
          <input className={inputCls} type="date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="block text-sm">Rate is
          <Select className={inputCls} aria-label="Rate basis" value={bothRates ? 'BOTH' : rateBasis} onChange={(e) => { setBothRates(e.target.value === 'BOTH'); setRateBasis(e.target.value === 'CP' ? 'CP' : 'TP') }} disabled={lines.length > 0 && !isEdit}>
            <option value="TP">TP (trade price)</option><option value="CP">CP (cost price)</option><option value="BOTH">CP/TP (both prices)</option>
          </Select>
          {lines.length > 0 && !isEdit && <span className="block text-xs text-neutral-500">Remove the lines to change it.</span>}
        </label>
      </div>

      <div className={`${cardCls} space-y-2`} role="group" aria-label="New line item">
        <h2 className="text-sm font-medium">{editingKey ? `Edit line ${lines.findIndex((l) => l.key === editingKey) + 1}` : `Line ${lines.length + 1}`}</h2>
        <div className="grid grid-cols-2 gap-2">
          <div className="col-span-2 text-sm">Product
            <SearchSelect label="Product" value={draft.productId} options={productOptions} hintSearchLabel="Search by generic name" onChange={pickProduct} emptyLabel={vendorId ? 'Select product' : 'Select a vendor first'} disabled={!vendorId} />
            {err('productId') && <p className="text-xs text-red-600">{errors.productId}</p>}
            {vendorId && draft.productId && last != null && <p className="text-xs text-neutral-500">Last price from this vendor: {last}</p>}
          </div>
          <label className="block text-sm">Batch #
            <input className={inputCls} value={draft.batchNumber} onChange={(e) => set({ batchNumber: e.target.value })} aria-invalid={!!err('batchNumber')} />
            {err('batchNumber') && <span className="text-xs text-red-600">{errors.batchNumber}</span>}
          </label>
          <label className="block text-sm">Expiry
            <input className={inputCls} type="date" min={todayIso()} value={draft.expiryDate} onChange={(e) => set({ expiryDate: e.target.value })} aria-invalid={!!err('expiryDate')} />
            {err('expiryDate') && <span className="text-xs text-red-600">{errors.expiryDate}</span>}
          </label>
          <label className="block text-sm">Qty
            <input className={inputCls} type="number" inputMode="numeric" min={0} value={draft.quantity} onChange={(e) => set({ quantity: e.target.value })} aria-invalid={!!err('quantity')} />
            {err('quantity') && <span className="text-xs text-red-600">{errors.quantity}</span>}
          </label>
          <label className="block text-sm">Bonus
            <input className={inputCls} type="number" inputMode="numeric" min={0} title="Free units from the vendor: added to stock, not paid for" value={draft.bonusQuantity} onChange={(e) => set({ bonusQuantity: e.target.value })} />
          </label>
          <label className="block text-sm">{bothRates ? 'TP Rate' : `Rate (${rateBasis})`}
            <input className={inputCls} type="number" inputMode="decimal" min={0} placeholder="0" value={draft.purchasePrice} onChange={(e) => set({ purchasePrice: e.target.value })} aria-invalid={!!err('purchasePrice')} />
            {err('purchasePrice') ? <span className="text-xs text-red-600">{errors.purchasePrice}</span> : hint && <span className="text-xs text-neutral-500">{hint}</span>}
          </label>
          {bothRates && (
            <label className="block text-sm">CP Rate
              <input className={inputCls} type="number" inputMode="decimal" min={0} placeholder="0" value={draft.costRate} onChange={(e) => set({ costRate: e.target.value })} aria-invalid={!!err('costRate')} />
              {err('costRate') && <span className="text-xs text-red-600">{errors.costRate}</span>}
            </label>
          )}
          <label className="block text-sm">Disc %
            <input className={inputCls} type="number" inputMode="decimal" min={0} max={100} readOnly={bothRates} title={bothRates ? 'Worked out from the CP and TP rates' : undefined} value={bothRates ? (derivedPct === undefined ? '' : String(Math.round(derivedPct * 100) / 100)) : draft.discountPercent} onChange={(e) => set({ discountPercent: e.target.value })} />
            {err('discountPercent') && <span className="text-xs text-red-600">{errors.discountPercent}</span>}
          </label>
          <label className="block text-sm">Tax %
            <input className={inputCls} type="number" inputMode="decimal" min={0} max={100} value={draft.taxPercent} onChange={(e) => set({ taxPercent: e.target.value })} />
            {err('taxPercent') && <span className="text-xs text-red-600">{errors.taxPercent}</span>}
          </label>
          <p className="self-end text-sm tabular-nums">Line total <b>{money(lineTotal({ quantity: Number(draft.quantity) || 0, purchasePrice: Number(draft.purchasePrice) || 0, discountPercent: rateBasis === 'TP' || bothRates ? cpPct : Number(draft.discountPercent) || 0, taxPercent: Number(draft.taxPercent) || 0 }))}</b></p>
        </div>
        <div className="flex gap-2">
          <button className={btnPrimary} disabled={!vendorId} onClick={() => commit()}>{editingKey ? 'Update line' : 'Add line'}</button>
          {(editingKey || draft.productId) && <button className={btn} onClick={clearEntry}>Clear</button>}
        </div>
      </div>

      {lines.length > 0 && (
        <ul className="space-y-2" aria-label="Purchase lines">
          {lines.map((l, i) => (
            <li key={l.key} className={cardCls}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold">{i + 1}. {l.productName}</p>
                  <p className="text-neutral-500">Batch {l.batchNumber} · Exp {new Date(l.expiryDate).toLocaleDateString('en-GB')}</p>
                  <p className="text-neutral-500 tabular-nums">{l.quantity}{l.bonusQuantity ? ` + ${l.bonusQuantity} free` : ''} × {bothRates ? `TP ${priceAmount(l.purchasePrice)} · CP ${priceAmount(roundPrice(l.purchasePrice * (1 - (l.discountPercent ?? 0) / 100)))}` : priceAmount(l.purchasePrice)}{l.discountPercent ? ` −${l.discountPercent.toFixed(2)}%` : ''}{l.taxPercent ? ` +${l.taxPercent}% tax` : ''}</p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <b className="tabular-nums">{money(lineTotal(l))}</b>
                  <div className="flex gap-2">
                    <button className={btn} onClick={() => editLine(l)}>Edit</button>
                    <button className={btn} onClick={() => { setLines((p) => p.filter((x) => x.key !== l.key)); if (editingKey === l.key) clearEntry() }}>Remove</button>
                  </div>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <p className="text-xs text-neutral-500">Press Enter in Tax % to add the line, Esc to clear the entry row.</p>
      {advOffered && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-teal-600/40 bg-teal-50 p-3 text-sm dark:bg-teal-900/20">
          <p>
            You have already paid this vendor <b className="tabular-nums">{wholeAmount(advBalance)}</b> in advance.
            {applyAdvance
              ? <> <b className="tabular-nums">{wholeAmount(advOffer)}</b> will be paid from it{advBalance - advOffer > 0.005 && <> and <b className="tabular-nums">{moneyAmount(advBalance - advOffer)}</b> stays as advance</>}.</>
              : <> Do you want to adjust it in this purchase?</>}
          </p>
          <button className={applyAdvance ? btn : btnPrimary} onClick={() => setChoice({ vendor: vendorId, apply: !applyAdvance, declined: false })}>{applyAdvance ? "Don't apply" : 'Apply advance'}</button>
        </div>
      )}

      <div className={`${cardCls} space-y-2`}>
        {!isEdit && <div className="grid grid-cols-2 gap-2">
          <label className="block text-sm">Payment status
            <Select className={inputCls} value={status} onChange={(e) => setStatus(e.target.value as PaymentStatus)}>
              <option value="UNPAID">Unpaid</option><option value="PARTIAL">Partial</option><option value="PAID">Paid</option>
            </Select>
          </label>
          <label className="block text-sm">Amount paid
            <input className={inputCls} type="number" inputMode="decimal" min={0} readOnly={status !== 'PARTIAL'} value={amountPaid} onChange={(e) => setPartialAmount(e.target.value)} />
          </label>
        </div>}
        {isEdit && (editPurchase?.amountPaid ?? 0) > 0 && <p className="text-sm text-neutral-500">Payment of {wholeAmount(editPurchase!.amountPaid)} is already recorded and stays as it is; the payment status follows the new total.</p>}
        <div className="flex items-center justify-between">
          <p className="text-sm">Grand total <b className="tabular-nums">{wholeAmount(grandTotal)}</b></p>
          <button className={btnPrimary} disabled={saving || lines.length === 0 || !branchId} onClick={complete}>{saving ? (isEdit ? 'Saving…' : 'Receiving…') : isEdit ? 'Save changes' : 'Receive purchase'}</button>
        </div>
      </div>

      {confirmNoCp && (
        <Modal title={rateBasis === 'CP' ? "TP can't be calculated" : "CP can't be calculated"} onClose={() => setConfirmNoCp(false)} footer={<><button className={btn} onClick={() => setConfirmNoCp(false)}>Go back</button><button className={btnPrimary} onClick={() => commit(true)}>Continue</button></>}>
          <p className="text-sm text-neutral-600 dark:text-neutral-300">
            {rateBasis === 'CP'
              ? `Calculate CP / TP on % is not enabled for this branch, so it's not possible to calculate the TP. Enable that configuration (Configurations menu), or continue and the TP will be the same as the CP (${Number(draft.purchasePrice) || 0}).`
              : `This line has no Disc % and Calculate CP / TP on % is not enabled for this branch, so it's not possible to calculate the CP. Enable that configuration (Configurations menu), or continue and the CP will be the same as the TP (${Number(draft.purchasePrice) || 0}).`}
          </p>
        </Modal>
      )}
      {pendingVendor && (
        <Modal title="Change vendor?" onClose={() => setPendingVendor(null)} footer={<><button className={btn} onClick={() => setPendingVendor(null)}>Keep current vendor</button><button className={btnPrimary} onClick={() => { setVendorId(pendingVendor); setLines([]); clearEntry(); setPendingVendor(null) }}>Change vendor</button></>}>
          <p className="text-sm">Changing the vendor will clear all line items you have added.</p>
        </Modal>
      )}
      {priceRows && (
        <Modal title="Product prices will change" onClose={() => setPriceRows(null)} footer={<>
          <button className={btn} disabled={saving} onClick={() => setPriceRows(null)}>Cancel</button>
          <button className={btn} disabled={saving} onClick={() => { const u = priceRows.map((r) => ({ productId: r.productId, updatePrices: false })); setPriceRows(null); void submit(u) }}>Keep current prices</button>
          <button className={btnPrimary} disabled={saving} onClick={() => { const u = priceRows.map((r) => ({ productId: r.productId, updatePrices: true })); setPriceRows(null); void submit(u) }}>Update prices &amp; save</button>
        </>}>
          {priceRows.map((r) => (
            <div key={r.productId} className="space-y-1 rounded border border-neutral-300 p-3 text-sm dark:border-neutral-700">
              <p className="text-[15px] font-semibold">{r.name}</p>
              {Math.abs(r.oldCp - r.newCp) > 0.005 && <p className="text-neutral-500">CP: {r.oldCp} → {r.newCp}</p>}
              {Math.abs(r.oldTp - r.newTp) > 0.005 && <p className="text-neutral-500">TP: {r.oldTp} → {r.newTp}</p>}
            </div>
          ))}
        </Modal>
      )}
      {pendingMove && (
        <Modal title="Batch change" onClose={() => setPendingMove(false)} footer={<><button className={btn} onClick={() => setPendingMove(false)}>Cancel</button><button className={btnPrimary} disabled={saving} onClick={() => { setPendingMove(false); void saveEdit() }}>I acknowledge, save</button></>}>
          <div className="space-y-2 text-sm">
            {lines.filter(isBatchMove).map((l) => (
              <p key={l.key}><b>{l.productName}</b>: {l.soldQuantity} of {l.sourceQuantity} units of batch <b>{l.sourceBatchNumber}</b> are already sold, so they stay on that batch. Only the remaining {l.quantity + (l.bonusQuantity ?? 0) - (l.soldQuantity ?? 0)} move to batch <b>{l.batchNumber}</b>. The purchase will show two rows for this product.</p>
            ))}
          </div>
        </Modal>
      )}
      {advancePrompt && (
        <Modal title="Use the vendor's advance?" onClose={() => setAdvancePrompt(null)} footer={<>
          <button className={btn} onClick={() => { const p = advancePrompt; setAdvancePrompt(null); setChoice({ vendor: vendorId, apply: false, declined: true }); void submit(p.priceUpdates, false) }}>No, pay normally</button>
          <button className={btnPrimary} onClick={() => { const p = advancePrompt; setAdvancePrompt(null); setChoice({ vendor: vendorId, apply: true, declined: false }); void submit(p.priceUpdates, true) }}>Use {wholeAmount(advOffer)} advance</button>
        </>}>
          <p className="text-sm">This vendor has an unspent advance of {moneyAmount(advBalance)}. Use {moneyAmount(advOffer)} of it to pay this purchase first? Whatever is left follows the payment fields above.</p>
        </Modal>
      )}
    </section>
  )
}
