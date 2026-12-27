import { wholeAmount } from '@/lib/money'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ApiError, apiFetch } from '@/api/client'
import { useAuth } from '@/auth/auth-store'
import { can, isAdmin } from '@/auth/permissions'
import { btn, btnPrimary, cardCls, inputCls } from '@/components/ui/Modal'
import { SearchSelect } from '@/components/ui/SearchSelect'
import { useOnline } from '@/hooks/useOnline'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import { uuidv7 } from '@/sync/ids'
import { openPdf } from '../sales/openPdf'
import { LumpVendorPayment, lumpEditOf, type LumpEdit } from './LumpVendorPayment'
import { useBranchChoice, useBranchScope } from '../shared/branch'
import {
  amountError, KIND_TEXT, lookupOf, normalizeTransactionNumber, num, RECEIPT_KIND, resultOf, round2, rowErrorsOf, rowOfInvoice, rowsOfTransaction, runningBalances, summaryOf, todayIso, transactionOf, VOIDED,
  type CashReceiptResult, type CashTransaction, type CashTransactionSummary, type Editing, type LookupInvoice, type LookupPurchase, type OutstandingParty, type PaginatedTransactions, type PaymentResult, type PaymentSummary, type PaymentTransaction,
  type ReceiptKind, type SheetRow,
} from './api'
import { Select } from '@/components/ui/Select'

const money = wholeAmount
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB')
const draftKey = (tenantId?: string) => `cash-receipt-sheet:${tenantId ?? ''}`

/** Cash Receipt / Bulk Purchase Receipt: the sheet of payments against invoices, saved as one transaction (T-0001 / PT-0001). */
export default function CashReceiptPage() {
  const { record } = useAuth()
  const online = useOnline()
  const admin = isAdmin(record)
  const bc = useBranchChoice()
  const scope = useBranchScope()
  const [params, setParams] = useSearchParams()

  const [kind, setKind] = useState<ReceiptKind>('sale')
  // An admin starts on the viewed branch, or the main branch when viewing all; they can switch any time. Branch users are pinned to their own.
  const [picked, setPicked] = useState<string>(scope ?? bc.active.find((b) => b.isMain)?.id ?? bc.active[0]?.id ?? '')
  const branchId = bc.lockedBranchId ?? (picked || null)
  const text = KIND_TEXT[kind]
  const txPrefix = RECEIPT_KIND[kind].prefix
  const [rows, setRows] = useState<SheetRow[]>([])
  const [batchId, setBatchId] = useState(() => uuidv7()) // one id per sheet: a retry or a double tap cannot save it twice
  const [saved, setSaved] = useState<{ result: CashReceiptResult; kind: ReceiptKind; branchId: string | null; queued?: boolean } | null>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  // A saved lump-sum transaction open in the Vendor Payments screen (edited by vendor, not row by row).
  const [lumpEdit, setLumpEdit] = useState<LumpEdit | null>(null)
  const branchCfg = useApiQuery<{ id: string; vendorPaymentMode?: string }[]>('/branches')
  const [readOnly, setReadOnly] = useState(false)
  const [highlight, setHighlight] = useState<string | null>(null)
  const [txInput, setTxInput] = useState<string>(txPrefix)
  const [txOpen, setTxOpen] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [findBy, setFindBy] = useState<'voucher' | 'party'>('voucher')
  const [partyId, setPartyId] = useState('')
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [voucherInput, setVoucherInput] = useState('')
  const [voucherQuery, setVoucherQuery] = useState('')
  const [selected, setSelected] = useState<LookupInvoice | null>(null)
  const [amountInput, setAmountInput] = useState('')
  const [differenceInput, setDifferenceInput] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [restored, setRestored] = useState(false)
  const pdfBusy = useRef(false)

  const bscope = { branch: branchId }
  const bq = branchId ? { branchId } : {}
  // Purchase endpoints speak vendors; map them to the sheet's shapes.
  const lookupQ = useApiQuery<(LookupInvoice | LookupPurchase)[]>(voucherQuery ? RECEIPT_KIND[kind].lookup : null, { q: voucherQuery, ...bq }, bscope)
  const matches = useMemo<LookupInvoice[]>(() => (lookupQ.data ?? []).map((m) => (kind === 'purchase' ? lookupOf(m as LookupPurchase) : (m as LookupInvoice))), [lookupQ.data, kind])
  const parties = useApiQuery<OutstandingParty[]>(findBy === 'party' ? RECEIPT_KIND[kind].outstanding : null, bq, bscope)
  const partyInvQ = useApiQuery<(LookupInvoice | LookupPurchase)[]>(partyId ? RECEIPT_KIND[kind].lookup : null, { [kind === 'purchase' ? 'vendorId' : 'customerId']: partyId, ...bq }, bscope)
  const partyInvoices = useMemo<LookupInvoice[]>(() => (partyInvQ.data ?? []).map((m) => (kind === 'purchase' ? lookupOf(m as LookupPurchase) : (m as LookupInvoice))), [partyInvQ.data, kind])
  const lastQ = useApiQuery<{ transaction: CashTransactionSummary | (PaymentSummary & { customers?: string[] }) | null }>(`${RECEIPT_KIND[kind].root}/last`, bq, bscope)
  const lastNumber = lastQ.data?.transaction?.transactionNumber ?? null
  const [txQuery, setTxQuery] = useState('')
  const txList = useApiQuery<PaginatedTransactions | { items: PaymentSummary[]; total: number; page: number; limit: number }>(txOpen ? RECEIPT_KIND[kind].root : null, { page: 1, limit: 8, q: txQuery === txPrefix ? undefined : txQuery || undefined, ...bq }, bscope)
  const txMatches = useMemo<CashTransactionSummary[]>(() => (txList.data?.items ?? []).map((t) => (kind === 'purchase' ? summaryOf(t as PaymentSummary) : (t as CashTransactionSummary))), [txList.data, kind])

  useEffect(() => { const t = setTimeout(() => setVoucherQuery(voucherInput.trim()), 300); return () => clearTimeout(t) }, [voucherInput])
  useEffect(() => { const t = setTimeout(() => setTxQuery(txInput.trim()), 300); return () => clearTimeout(t) }, [txInput])
  // My last created or edited transaction goes into the box, ready to Load. It never overwrites something typed or loaded.
  useEffect(() => { if (lastNumber) setTxInput((c) => (c === txPrefix && !editing ? lastNumber : c)) }, [lastNumber]) // eslint-disable-line react-hooks/exhaustive-deps

  // Restore an unsaved sheet after a refresh. Storage can be unavailable, so every access is guarded.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(draftKey(record?.tenantId))
      if (raw) {
        const s = JSON.parse(raw) as { kind?: ReceiptKind; rows?: SheetRow[]; batchId?: string; branchId?: string }
        if (s.kind === 'purchase') { setKind('purchase'); setTxInput(RECEIPT_KIND.purchase.prefix) }
        setRows((s.rows ?? []).map((r) => ({ ...r, difference: r.difference ?? '' })))
        if (s.batchId) setBatchId(s.batchId)
        if (admin && s.branchId) setPicked(s.branchId)
      }
    } catch { /* ignore */ }
    setRestored(true)
  }, [record?.tenantId, admin])
  useEffect(() => {
    if (!restored) return
    try {
      // An edit session is never kept as a draft: it reloads from the saved transaction.
      if (rows.length === 0 || editing) window.localStorage.removeItem(draftKey(record?.tenantId))
      else window.localStorage.setItem(draftKey(record?.tenantId), JSON.stringify({ rows, batchId, branchId, kind }))
    } catch { /* ignore */ }
  }, [restored, rows, batchId, branchId, kind, editing, record?.tenantId])

  const computed = useMemo(() => runningBalances(rows), [rows])
  const accountBalance = useMemo(() => {
    if (!selected) return null
    const first = rows.find((r) => r.customerId === selected.customerId)
    const base = first ? first.customerBalance : selected.customerBalance
    return round2(base - rows.filter((r) => r.customerId === selected.customerId).reduce((s, r) => s + num(r.amount) + num(r.difference), 0))
  }, [selected, rows])
  const total = round2(rows.reduce((s, r) => s + num(r.amount), 0))
  const differenceTotal = round2(rows.reduce((s, r) => s + num(r.difference), 0))

  const resetForm = () => { setSelected(null); setVoucherInput(''); setVoucherQuery(''); setAmountInput(''); setDifferenceInput(''); setFormError(null) }
  const inSheet = (invoiceId: string) => rows.some((r) => r.invoiceId === invoiceId)

  const pick = (inv: LookupInvoice) => {
    if (inSheet(inv.id)) { setFormError('Already in sheet'); return }
    setSelected(inv); setVoucherInput(inv.invoiceNumber); setVoucherQuery(''); setFormError(null)
  }
  const addRow = () => {
    if (!selected) return setFormError('Select a voucher first')
    if (!selected.payable) return setFormError('Already paid')
    const err = amountError(amountInput, selected.balance, differenceInput, money)
    if (err) return setFormError(err)
    setRows((p) => [...p, rowOfInvoice(selected, amountInput, differenceInput)])
    resetForm()
  }
  const tickable = partyInvoices.filter((i) => i.payable && !inSheet(i.id))
  const tickedNow = tickable.filter((i) => ticked.has(i.id))
  const addTicked = () => { if (tickedNow.length === 0) return; setRows((p) => [...p, ...tickedNow.map((i) => rowOfInvoice(i))]); setTicked(new Set()); setFormError(null) }
  const updateRow = (key: string, patch: Partial<SheetRow>) => !readOnly && setRows((p) => p.map((r) => (r.key === key ? { ...r, ...patch, error: undefined } : r)))
  const removeRow = (key: string) => !readOnly && setRows((p) => p.filter((r) => r.key !== key))

  const openTransaction = (tx: CashTransaction) => {
    const lump = tx as CashTransaction & { lump?: boolean }
    if (lump.lump) {
      setReadOnly(false); setHighlight(null); setRows([]); setEditing(null)
      setLumpEdit(lumpEditOf(lump as never))
      setTxInput(tx.transactionNumber); setSaved(null)
      if (admin) setPicked(tx.branchId)
      resetForm()
      return
    }
    setLumpEdit(null)
    setReadOnly(false); setHighlight(null)
    setRows(rowsOfTransaction(tx))
    setEditing({ number: tx.transactionNumber, version: tx.version, voucherNumber: tx.voucherNumber })
    setTxInput(tx.transactionNumber); setSaved(null)
    if (admin) setPicked(tx.branchId)
    resetForm()
  }
  const fetchTransaction = async (number: string) => {
    const t = await apiFetch<CashTransaction | PaymentTransaction>(`${RECEIPT_KIND[kind].root}/by-number/${encodeURIComponent(number)}`, { branch: branchId })
    return kind === 'purchase' ? transactionOf(t as PaymentTransaction) : (t as CashTransaction)
  }
  /** Resolves true when the transaction was loaded. */
  const handleLoad = async (raw = txInput, k: ReceiptKind = kind): Promise<boolean> => {
    setTxOpen(false); setLoadError(null)
    const number = normalizeTransactionNumber(raw, k)
    if (!number) { setLoadError(`Enter a transaction number like ${RECEIPT_KIND[k].prefix}0001`); return false }
    if (rows.length > 0 && !editing && !window.confirm('Discard the entries on screen and load this transaction?')) return false
    try { openTransaction(await fetchTransaction(number)); return true }
    catch (e) { setLoadError(e instanceof ApiError ? `${number}: ${e.message}` : `${number}: could not be loaded`); return false }
  }

  // A link from the transactions list (?transaction=T-0001) opens that transaction straight away; a PT- number opens the purchase sheet.
  const linkDone = useRef<string | null>(null)
  const linkNumber = params.get('transaction')
  useEffect(() => {
    if (!restored || !linkNumber || linkDone.current === linkNumber) return
    linkDone.current = linkNumber
    const wanted: ReceiptKind = /^pt-?/i.test(linkNumber.trim()) ? 'purchase' : 'sale'
    const readonly = params.get('readonly') === '1'
    const invoice = params.get('invoice')
    setParams({}, { replace: true })
    setKind(wanted)
    void (async () => {
      const number = normalizeTransactionNumber(linkNumber, wanted)
      if (!number) return
      try {
        const t = await apiFetch<CashTransaction | PaymentTransaction>(`${RECEIPT_KIND[wanted].root}/by-number/${encodeURIComponent(number)}`)
        openTransaction(wanted === 'purchase' ? transactionOf(t as PaymentTransaction) : (t as CashTransaction))
        // From the ledger: view only. From a payment: editable as usual. Either way the entry of that invoice is highlighted.
        if (readonly) setReadOnly(true)
        setHighlight(invoice)
      } catch (e) { setLoadError(e instanceof ApiError ? `${number}: ${e.message}` : `${number}: could not be loaded`) }
    })()
  }, [restored, linkNumber]) // eslint-disable-line react-hooks/exhaustive-deps

  const exitEditing = () => { setLumpEdit(null); setReadOnly(false); setHighlight(null); setEditing(null); setTxInput(lastNumber ?? txPrefix); setLoadError(null); setRows([]); resetForm() }
  const switchKind = (k: ReceiptKind) => { setKind(k); setTxInput(RECEIPT_KIND[k].prefix); setSaved(null); setLoadError(null); setFindBy('voucher'); setPartyId(''); setTicked(new Set()); resetForm() }

  const applyRowErrors = (e: unknown): boolean => {
    const errs = rowErrorsOf(e)
    if (!errs.length) return false
    setRows((p) => p.map((r) => ({ ...r, error: errs.find((x) => x.invoiceId === r.invoiceId)?.reason })))
    setFormError('Nothing was saved. Some rows failed validation.')
    return true
  }

  const saveEdits = async () => {
    if (readOnly || !editing || rows.length === 0 || saving) return
    const withErrors = rows.map((r) => ({ ...r, error: r.error === VOIDED ? VOIDED : amountError(r.amount, r.balance, r.difference, money) }))
    if (withErrors.some((r) => r.error)) { setRows(withErrors); setFormError('Fix the highlighted rows before saving'); return }
    setSaving(true); setFormError(null)
    try {
      const r = await performWrite<CashTransaction | PaymentTransaction>({
        label: `Edit ${editing.number}`, type: 'cash-receipt.update', entity: 'cash-receipts',
        request: { method: 'PATCH', path: `${RECEIPT_KIND[kind].root}/by-number/${encodeURIComponent(editing.number)}`, body: { expectedVersion: editing.version, rows: rows.map((x) => ({ entryId: x.entryId, invoiceId: x.invoiceId, amount: Number(x.amount), difference: num(x.difference) })) } },
      })
      invalidateApi()
      const tx = r.status === 'done' ? (kind === 'purchase' ? transactionOf(r.data as PaymentTransaction) : (r.data as CashTransaction)) : null
      setEditing(null); setRows([]); setLoadError(null); setSaved(null); setTxInput(tx?.transactionNumber ?? editing.number); resetForm()
      setFormError(null)
      setNotice(tx ? `Saved edits to ${tx.transactionNumber} (version ${tx.version}), total Rs. ${money(tx.total)}` : null)
    } catch (e) {
      if (!applyRowErrors(e)) {
        if (e instanceof ApiError && e.status === 409) {
          // Someone else changed it first: show their version instead of overwriting it.
          try { openTransaction(await fetchTransaction(editing.number)); setFormError('Someone else changed this transaction first. Their version is shown.') } catch { /* shown below */ }
        } else setFormError(e instanceof ApiError ? e.message : (e as Error).message)
      }
    } finally { setSaving(false) }
  }
  const [notice, setNotice] = useState<string | null>(null)

  const save = async () => {
    if (readOnly) return
    if (editing) return saveEdits()
    if (rows.length === 0 || saving) return
    const withErrors = rows.map((r) => ({ ...r, error: amountError(r.amount, r.balance, r.difference, money) }))
    if (withErrors.some((r) => r.error)) { setRows(withErrors); setFormError('Fix the highlighted rows before saving'); return }
    if (!branchId) { setFormError('Select a branch first'); return }
    setSaving(true); setFormError(null); setNotice(null)
    try {
      const r = await performWrite<CashReceiptResult | PaymentResult>({
        label: `${text.title} · ${rows.length} entr${rows.length === 1 ? 'y' : 'ies'} · ${money(total)}`, type: 'cash-receipt.create', entity: 'cash-receipts', clientId: batchId, replaySafe: true,
        request: { method: 'POST', path: RECEIPT_KIND[kind].root, body: { batchId, date: todayIso(), method: 'CASH', rows: rows.map((x) => ({ invoiceId: x.invoiceId, amount: Number(x.amount), ...(num(x.difference) > 0 ? { difference: num(x.difference) } : {}) })) } },
      })
      invalidateApi()
      if (r.status === 'done') { const res = kind === 'purchase' ? resultOf(r.data as PaymentResult) : (r.data as CashReceiptResult); setSaved({ result: res, kind, branchId }); if (res.transactionNumber) setTxInput(res.transactionNumber) }
      else setNotice(`${text.title} saved on this device. It is sent when you are back online.`)
      setRows([]); setBatchId(uuidv7()); resetForm()
    } catch (e) {
      if (!applyRowErrors(e)) setFormError(e instanceof ApiError ? e.message : (e as Error).message)
    } finally { setSaving(false) }
  }

  const print = async (suffix = '') => {
    if (!saved || pdfBusy.current) return
    pdfBusy.current = true
    try { await openPdf(`${RECEIPT_KIND[saved.kind].root}/${saved.result.id}/pdf?branchId=${saved.branchId ?? ''}${suffix}`) } catch (e) { setFormError((e as Error).message) } finally { pdfBusy.current = false }
  }

  const partyOptions = (parties.data ?? []).map((p) => ({ value: p.id, label: kind === 'sale' && p.territory?.trim() ? `${p.name} (${p.territory.trim()})` : p.name, hint: `${p.openInvoices} ${p.openInvoices === 1 ? 'invoice' : 'invoices'} · ${money(p.due)}` }))
  const needBranch = admin && !branchId
  // Configurations > Vendor payment mode: lump sum turns the purchase sheet into "pay a vendor one amount"; a saved lump transaction always opens this way.
  const lumpMode = kind === 'purchase' && !editing && rows.length === 0 && (!!lumpEdit || (branchCfg.data ?? []).find((b) => b.id === branchId)?.vendorPaymentMode === 'LUMP_SUM')
  const perm = `${RECEIPT_KIND[kind].permission}:${editing ? 'update' : 'create'}`

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{text.title}</h1>
        <Link className={btn} to="/sales/cash-receipt-transactions">Transactions</Link>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border border-neutral-300 p-0.5 dark:border-neutral-700" role="group" aria-label="Receipt type">
          {(['sale', 'purchase'] as const).map((k) => (
            <button key={k} type="button" aria-pressed={kind === k} className={`rounded-md px-3 py-1.5 text-sm disabled:opacity-50 ${kind === k ? 'bg-teal-700 text-white' : ''}`} disabled={rows.length > 0 || !!editing || !!lumpEdit || !can(record, `${RECEIPT_KIND[k].permission}:read`)} onClick={() => switchKind(k)}>{k === 'sale' ? 'Sales' : 'Purchase'}</button>
          ))}
        </div>
        {!bc.canChoose && <input className={`${inputCls} w-auto`} aria-label="Branch" readOnly disabled value={bc.active.find((b) => b.id === branchId)?.name ?? (record?.branches ?? []).find((b) => b.id === branchId)?.name ?? ''} />}
        {bc.canChoose && (
          <Select className={`${inputCls} w-auto`} aria-label="Branch" value={branchId ?? ''} disabled={rows.length > 0} onChange={(e) => { setPicked(e.target.value); resetForm(); setPartyId('') }}>
            <option value="">Select branch</option>
            {bc.active.map((b) => <option key={b.id} value={b.id}>{b.isMain ? `${b.name} (Main)` : b.name}</option>)}
          </Select>
        )}
      </div>
      {needBranch && <p role="status" className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-100">{text.branchHint}</p>}
      {!online && <p role="status" className="text-xs text-neutral-500">You are offline. Invoices you looked up earlier are on this device; a new sheet or an edit is saved and sent when you are back online. Loading by number and vouchers need a connection.</p>}

      {saved && (
        <div className={`${cardCls} space-y-2`} role="status">
          <p>{saved.result.transactionNumber && <b>{saved.result.transactionNumber}: </b>}{saved.result.count} {KIND_TEXT[saved.kind].saved}{saved.result.count === 1 ? '' : 's'} saved, total Rs. {money(saved.result.total)} ({saved.result.voucherNumber})</p>
          <div className="flex flex-wrap gap-2">
            <button className={btn} disabled={!online} onClick={() => void print()}>Voucher</button>
            {saved.result.rows.map((r) => <button key={r.invoiceId} className={btn} disabled={!online} onClick={() => void print(`&invoiceId=${r.invoiceId}`)}>{r.invoiceNumber}</button>)}
            <button className={btn} onClick={() => setSaved(null)}>Dismiss</button>
          </div>
        </div>
      )}
      {notice && <p role="status" className={`${cardCls} flex items-center justify-between gap-2`}><span>{notice}</span><button className={btn} onClick={() => setNotice(null)}>Dismiss</button></p>}
      {loadError && <p role="alert" className={`${cardCls} flex items-center justify-between gap-2 text-red-700 dark:text-red-300`}><span>{loadError}</span><button className={btn} onClick={() => setLoadError(null)}>Dismiss</button></p>}
      {editing && (
        <p role="status" className={`${cardCls} flex flex-wrap items-center justify-between gap-2 border-teal-600`}>
          <span>{readOnly ? <>Viewing <b>{editing.number}</b> ({editing.voucherNumber}, version {editing.version}) from the ledger. View only: nothing can be changed here.</> : <>Editing <b>{editing.number}</b> ({editing.voucherNumber}, version {editing.version}). Changes update the saved payments in place.</>}</span>
          <button className={btn} onClick={exitEditing}>{readOnly ? 'Close' : 'Exit edit'}</button>
        </p>
      )}

      {lumpMode ? (
        <LumpVendorPayment
          branchId={branchId} online={online} needBranch={needBranch}
          canCreate={can(record, 'cash_payment:create')} canUpdate={can(record, 'cash_payment:update')}
          editing={lumpEdit} onEdited={setLumpEdit} onExit={exitEditing}
          txInput={txInput} onTxInput={setTxInput} onLoad={() => void handleLoad()}
          onSaved={(result) => { setSaved({ result, kind: 'purchase', branchId }); setNotice(null) }}
          onQueued={() => setNotice('Vendor Payments saved on this device. It is sent when you are back online.')}
        />
      ) : (<>
      {!readOnly && (
        <div className={`${cardCls} space-y-3`}>
          <div className="relative">
            <label className="block text-sm font-medium">Transaction #</label>
            <div className="flex gap-1">
              <input className={`${inputCls} ${editing ? 'border-teal-600' : ''}`} aria-label="Transaction number" value={txInput} placeholder={`${txPrefix}0001`}
                onChange={(e) => { const v = e.target.value.toUpperCase(); setTxInput(v.startsWith(txPrefix) ? v : `${txPrefix}${v.replace(/^P?T-?/, '')}`); setTxOpen(true) }}
                onFocus={(e) => { setTxOpen(true); e.currentTarget.select() }} onBlur={() => setTimeout(() => setTxOpen(false), 150)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void handleLoad() } }} />
              <button className={btn} disabled={txInput.trim() === txPrefix || !online} onClick={() => void handleLoad()}>Load</button>
            </div>
            {txOpen && (
              <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-neutral-300 bg-white shadow-md dark:border-neutral-700 dark:bg-neutral-900">
                {txMatches.length === 0 ? <li className="p-3 text-sm text-neutral-500">{txList.loading ? 'Searching...' : 'No transactions found'}</li> : txMatches.map((t) => (
                  <li key={t.id}><button type="button" className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm" onMouseDown={(e) => { e.preventDefault(); setTxInput(t.transactionNumber); void handleLoad(t.transactionNumber) }}>
                    <span className="min-w-0"><b>{t.transactionNumber}</b> <span className="text-neutral-500">{t.voucherNumber}</span><span className="block truncate text-xs text-neutral-500">{fmtDate(t.date)} · {t.customers.join(', ')}</span></span>
                    <span className="tabular-nums">{money(t.total)}</span>
                  </button></li>
                ))}
              </ul>
            )}
          </div>

          <div role="radiogroup" aria-label="Find invoices by" className="flex items-center gap-4 text-sm text-neutral-600 dark:text-neutral-400">
            {([['voucher', 'Voucher #'], ['party', text.party]] as const).map(([v, label]) => (
              <label key={v} className="flex items-center gap-1"><input type="radio" name="find-by" checked={findBy === v} disabled={!!editing} onChange={() => { setFindBy(v); setSelected(null); setVoucherInput(''); setPartyId(''); setTicked(new Set()); setFormError(null) }} /> {label}</label>
            ))}
          </div>

          {findBy === 'party' ? (
            <div className="space-y-2">
              <SearchSelect label={text.party} value={partyId} options={partyOptions} onChange={(id) => { setPartyId(id); setTicked(new Set()); setFormError(null) }} placeholder={`Search ${text.party.toLowerCase()}`} disabled={needBranch} />
              {partyId && (
                <div className="rounded-lg border border-neutral-300 dark:border-neutral-700">
                  <div className="flex items-center justify-between gap-2 border-b border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700">
                    <label className="flex items-center gap-2 font-medium"><input type="checkbox" aria-label="Select all invoices" checked={tickable.length > 0 && tickedNow.length === tickable.length} disabled={tickable.length === 0} onChange={(e) => setTicked(e.target.checked ? new Set(tickable.map((i) => i.id)) : new Set())} />{partyInvQ.loading && !partyInvQ.data ? 'Loading...' : `${partyInvoices.length} unpaid or partly paid ${partyInvoices.length === 1 ? 'invoice' : 'invoices'}`}</label>
                    <button className={btnPrimary} disabled={tickedNow.length === 0} onClick={addTicked}>Add selected ({tickedNow.length})</button>
                  </div>
                  {partyInvoices.length === 0 ? <p className="p-3 text-sm text-neutral-500">{partyInvQ.loading ? 'Searching...' : 'No outstanding invoices for this party'}</p> : (
                    <ul className="max-h-64 divide-y divide-neutral-200 overflow-auto dark:divide-neutral-800">
                      {partyInvoices.map((i) => {
                        const already = inSheet(i.id)
                        return (
                          <li key={i.id} className={`flex items-start gap-3 px-3 py-2 text-sm ${already ? 'text-neutral-500' : ''}`}>
                            <input type="checkbox" className="mt-1" aria-label={`Select ${i.invoiceNumber}`} checked={already || ticked.has(i.id)} disabled={already || !i.payable} onChange={(e) => setTicked((p) => { const n = new Set(p); if (e.target.checked) n.add(i.id); else n.delete(i.id); return n })} />
                            <div className="min-w-0 flex-1"><b>{i.invoiceNumber}</b>{already && <span className="ml-2 text-xs">Already in sheet</span>}<p className="text-xs text-neutral-500">{fmtDate(i.saleDate)} · {text.invoiceCol} {money(i.netTotal)} · {text.settledCol} {money(i.received)}</p></div>
                            <b className="tabular-nums">{money(i.balance)}</b>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="relative">
                <label className="block text-sm font-medium">Voucher #</label>
                <input className={inputCls} aria-label="Voucher number" value={voucherInput} disabled={needBranch} placeholder="Search invoice number"
                  onChange={(e) => { setVoucherInput(e.target.value); setSelected(null); setFormError(null) }}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); const m = matches.find((x) => x.invoiceNumber === voucherInput.trim()) ?? matches[0]; if (m) pick(m) } }} />
                {voucherQuery && !selected && (
                  <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-neutral-300 bg-white shadow-md dark:border-neutral-700 dark:bg-neutral-900">
                    {matches.length === 0 ? <li className="p-3 text-sm text-neutral-500">{lookupQ.loading ? 'Searching...' : 'No outstanding invoices found'}</li> : matches.map((m) => (
                      <li key={m.id}><button type="button" className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm ${m.payable ? '' : 'text-neutral-500'}`} onClick={() => pick(m)}>
                        <span><b>{m.invoiceNumber}</b> <span className="text-neutral-500">{m.customerName}{kind === 'sale' && m.customerTerritory ? ` (${m.customerTerritory})` : ''}</span></span>
                        {m.payable ? <span className="tabular-nums">{money(m.balance)}</span> : <span className="rounded-full bg-neutral-200 px-2 py-0.5 text-xs dark:bg-neutral-800">Paid</span>}
                      </button></li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <label className="block text-sm">Date<input className={inputCls} readOnly tabIndex={-1} value={selected ? fmtDate(selected.saleDate) : ''} /></label>
                <label className="block text-sm">Amount
                  <span className="flex gap-1"><input className={inputCls} type="number" inputMode="decimal" min={0} step="1" aria-label="Amount" value={amountInput} disabled={!selected || !selected.payable} placeholder={selected && !selected.payable ? 'Already paid' : undefined} onChange={(e) => { setAmountInput(e.target.value); setFormError(null) }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addRow() } }} />
                    <button type="button" className={btn} title="Fill full balance (F2)" disabled={!selected || !selected.payable} onClick={() => selected && setAmountInput(String(selected.balance))}>Full</button></span>
                </label>
                <label className="block text-sm">Difference
                  <span className="flex gap-1"><input className={inputCls} type="number" inputMode="decimal" min={0} step="1" aria-label="Difference" value={differenceInput} disabled={!selected || !selected.payable} onChange={(e) => { setDifferenceInput(e.target.value); setFormError(null) }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addRow() } }} />
                    <button title="Write off what is left after the amount" type="button" className={btn} disabled={!selected || !selected.payable || num(amountInput) <= 0} onClick={() => selected && setDifferenceInput(String(Math.max(round2(selected.balance - num(amountInput)), 0)))}>Settle</button></span>
                </label>
              </div>
              {num(differenceInput) > 0 && (
                <div className="space-y-1 text-sm">
                  {kind === 'sale' ? <p><span className="text-neutral-500">Exp Category</span> <b>Difference</b> · <span className="text-neutral-500">Exp Sub Category</span> <b>Sales Difference</b></p> : <p><span className="text-neutral-500">Booked to</span> <b>Purchase Discount (income)</b></p>}
                  <p className="text-neutral-500" data-testid="difference-note">{money(num(amountInput))} + {money(num(differenceInput))} difference = {money(num(amountInput) + num(differenceInput))}{selected && Math.abs(num(amountInput) + num(differenceInput) - selected.balance) < 0.005 ? ' — invoice will be set to paid' : ''}</p>
                </div>
              )}
              <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                {([['Account Balance', accountBalance], [`${text.invoiceCol} Amount`, selected?.netTotal ?? null], [`${text.settledCol} Amount`, selected?.received ?? null], ['Balance', selected?.balance ?? null]] as const).map(([k, v]) => (
                  <div key={k}><dt className="text-neutral-500">{k}</dt><dd className="font-semibold tabular-nums">{v === null ? '-' : money(v)}</dd></div>
                ))}
              </dl>
              <button className={btnPrimary} disabled={!selected || !selected.payable} onClick={addRow}>Add entry</button>
            </div>
          )}
        </div>
      )}
      {formError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{formError}</p>}

      <ul className="space-y-2">
        {rows.length === 0 && <li className={`${cardCls} py-6 text-center text-neutral-500`}>No entries yet. Type a voucher number above, or load a transaction.</li>}
        {rows.map((r, i) => {
          const err = readOnly ? undefined : (r.error ?? amountError(r.amount, r.balance, r.difference, money))
          return (
            <li key={r.key} className={`${cardCls} ${highlight && r.invoiceId === highlight ? 'border-l-4 border-l-teal-600 bg-teal-50 dark:bg-teal-900/20' : ''}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold">{i + 1}. {r.customerName}</p>
                  <p className="text-neutral-500">{text.invoiceCol} {r.invoiceNumber} · {fmtDate(r.saleDate)}</p>
                  <p className="text-neutral-500 tabular-nums">{text.balCol} {money(computed[i].custBal)} · Invoice {money(r.voucherAmount)} · {text.settledCol} {money(r.received)}</p>
                </div>
                {!readOnly && <button className={btn} aria-label="Remove row" onClick={() => removeRow(r.key)}>Remove</button>}
              </div>
              <div className="mt-2 grid grid-cols-3 items-end gap-2">
                <label className="text-xs text-neutral-500">Amount
                  {readOnly ? <p className="text-sm tabular-nums text-inherit">{money(Number(r.amount))}</p> : <input className={`${inputCls} text-right`} type="number" inputMode="decimal" min={0} step="1" aria-label={`Amount for ${r.invoiceNumber}`} aria-invalid={!!err} value={r.amount} disabled={r.locked} title={r.locked ? 'Fully paid: remove this entry to change it' : undefined} onChange={(e) => updateRow(r.key, { amount: e.target.value })} />}
                </label>
                <label className="text-xs text-neutral-500">Difference
                  {readOnly || r.locked ? <p className="text-sm tabular-nums text-inherit">{num(r.difference) > 0 ? money(num(r.difference)) : '-'}</p> : <input className={`${inputCls} text-right`} type="number" inputMode="decimal" min={0} step="1" aria-label="Row difference" value={r.difference} onChange={(e) => updateRow(r.key, { difference: e.target.value })} />}
                </label>
                <p className="text-xs text-neutral-500">Final Bal.<span className="block text-sm font-semibold tabular-nums text-inherit">{money(computed[i].finalBal)}</span></p>
              </div>
              {err && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{err}</p>}
            </li>
          )
        })}
      </ul>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-neutral-300 px-4 py-3 text-sm dark:border-neutral-700">
        <span>Entries: <b>{rows.length}</b></span>
        <span>Total: <b className="tabular-nums">Rs. {money(total)}</b>{differenceTotal > 0 && <> + Difference: <b className="tabular-nums">Rs. {money(differenceTotal)}</b></>}</span>
      </div>
      {!readOnly && (
        <div className="flex justify-end">
          <button className={btnPrimary} onClick={() => void save()} disabled={!can(record, perm) || rows.length === 0 || saving}>{saving ? 'Saving...' : editing ? 'Save edits' : 'Save'}</button>
        </div>
      )}
      </>)}
    </section>
  )
}
