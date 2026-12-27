import { FilterPanel, FilterToggle } from '@/components/ui/FilterPanel'
import { moneyAmount } from '@/lib/money'
import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ApiError } from '@/api/client'
import { useDialogDraft } from '@/lib/form-draft'
import { DraftNotice } from '@/components/ui/DraftNotice'
import { useAuth } from '@/auth/auth-store'
import { can } from '@/auth/permissions'
import { DataNotice } from '@/components/ui/DataNotice'
import { btn, btnPrimary, cardCls, inputCls, Modal } from '@/components/ui/Modal'
import { SearchSelect } from '@/components/ui/SearchSelect'
import { ReportButton } from '@/components/ui/ReportButton'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States'
import { useOnline } from '@/hooks/useOnline'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import type { Purchase } from '../purchases/api'
import type { Sale } from '../sales/api'
import { useBranchScope } from '../shared/branch'
import { clampQty, inRange, returnBody, returnRows, returnTotals, settlementLabel, type ReturnablePurchaseItem, type ReturnableSaleItem, type ReturnKind, type ReturnRecord } from './returns-api'

const money = moneyAmount
const todayIso = () => new Date().toISOString().slice(0, 10)

/** Sale and purchase returns: pick a document, enter quantities per batch, and browse the recorded returns. */
export function ReturnsPage() {
  const { record } = useAuth()
  const online = useOnline()
  const scope = useBranchScope()
  const [params, setParams] = useSearchParams()
  const [mode, setMode] = useState<ReturnKind>(params.get('mode') === 'purchase' ? 'purchase' : 'sale')
  const [invoiceId, setInvoiceId] = useState('')
  const [reason, setReason] = useState('')
  const [returnDate, setReturnDate] = useState(todayIso())
  const [quantities, setQuantities] = useState<Record<string, number>>({})
  const [range, setRange] = useState({ from: '', to: '' })
  const [detail, setDetail] = useState<ReturnRecord | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // An unfinished return is kept when you leave for another menu, and comes back when you return (a ledger link's ?mode wins).
  const draft = useDialogDraft('return', true, { mode, invoiceId, reason, returnDate, quantities },
    (d) => { if (!params.get('mode')) setMode(d.mode); setInvoiceId(d.invoiceId); setReason(d.reason); setReturnDate(d.returnDate); setQuantities(d.quantities) },
    (d) => !d.invoiceId && !d.reason.trim() && !Object.values(d.quantities).some((q) => q > 0))

  const history = useApiQuery<ReturnRecord[]>(`/accounting/returns/${mode}`)
  const sales = useApiQuery<Sale[]>(mode === 'sale' ? '/sales' : null, scope ? { branchId: scope } : undefined)
  const purchases = useApiQuery<Purchase[]>(mode === 'purchase' ? '/purchases' : null, scope ? { branchId: scope } : undefined)
  const saleItems = useApiQuery<ReturnableSaleItem[]>(mode === 'sale' && invoiceId ? '/accounting/returns/sale/returnable' : null, { saleId: invoiceId })
  const purchaseItems = useApiQuery<ReturnablePurchaseItem[]>(mode === 'purchase' && invoiceId ? '/accounting/returns/purchase/returnable' : null, { purchaseId: invoiceId })
  const rows = useMemo(() => returnRows(mode, saleItems.data ?? [], purchaseItems.data ?? []), [mode, saleItems.data, purchaseItems.data])
  const list = useMemo(() => (Array.isArray(history.data) ? history.data : []).filter((r) => inRange(r.returnDate, range.from, range.to)), [history.data, range])
  const totals = useMemo(() => returnTotals(list), [list])
  const docs = mode === 'sale' ? (Array.isArray(sales.data) ? sales.data : []).map((s) => ({ value: s.id, label: s.invoiceNumber })) : (Array.isArray(purchases.data) ? purchases.data : []).map((p) => ({ value: p.id, label: p.purchaseNumber }))
  const hasQty = Object.values(quantities).some((v) => v > 0)

  // A ledger link to a return arrives as ?mode=purchase&open=<id>.
  const openId = params.get('open')
  useEffect(() => {
    const m = openId ? list.find((r) => r.id === openId) : undefined
    if (m) { setDetail(m); setParams({}, { replace: true }) }
  }, [openId, list]) // eslint-disable-line react-hooks/exhaustive-deps

  const reset = () => { setInvoiceId(''); setQuantities({}) }
  const discard = () => { draft.clear(); reset(); setReason(''); setReturnDate(todayIso()) }
  const switchMode = (m: ReturnKind) => { setMode(m); reset() }

  const submit = async () => {
    setBusy(true); setError(null)
    try {
      await performWrite({ label: `${mode === 'sale' ? 'Sale' : 'Purchase'} return`, type: `returns.${mode}`, entity: 'returns', request: { method: 'POST', path: `/accounting/returns/${mode}`, body: returnBody(mode, invoiceId, rows, quantities, reason, returnDate) } })
      draft.clear(); invalidateApi(); reset(); setReason('')
    } catch (e) { setError(e instanceof ApiError ? e.message : (e as Error).message) } finally { setBusy(false) }
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h1 className="text-xl font-semibold">Returns</h1><p className="text-sm text-neutral-500">Return sold or purchased stock, with cumulative quantity tracking so the same stock can never be returned twice.</p></div>
        <FilterToggle />
      </div>
      <div className="flex gap-2">
        <div className="flex flex-1 flex-wrap gap-2 [&>*]:flex-1">
        <ReportButton title={mode === 'sale' ? 'Sale Returns' : 'Purchase Returns'} subtitle={range.from || range.to ? `${range.from || 'start'} to ${range.to || 'today'}` : 'All dates'} totalColumns={['Total']}
          summary={[[mode === 'sale' ? 'Sale returns' : 'Purchase returns', totals.count], ['Total returned', Math.round(totals.returned)], ['Cancelled by void', Math.round(totals.cancelled)]]}
          rows={list.map((r) => ({ 'Return #': r.returnNumber ?? '', Date: new Date(r.returnDate).toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' }), Invoice: (mode === 'sale' ? r.invoiceNumber : r.purchaseNumber) ?? '', [mode === 'sale' ? 'Customer' : 'Vendor']: (mode === 'sale' ? r.customerName : r.vendorName) ?? '', Total: Math.round(r.total ?? 0), Type: r.kind === 'CANCELLATION' ? 'Cancelled by void' : 'Return', Reason: r.reason ?? '' }))} />
        </div>
      </div>
      {draft.resumed && <DraftNotice what="return" onDiscard={discard} />}
      <div className="inline-flex rounded-lg border border-neutral-300 p-0.5 dark:border-neutral-700" role="group" aria-label="Return type">
        {(['sale', 'purchase'] as const).map((m) => <button key={m} aria-pressed={mode === m} className={`rounded-md px-4 py-1.5 text-sm ${mode === m ? 'bg-teal-700 text-white' : ''}`} onClick={() => switchMode(m)}>{m === 'sale' ? 'Sale Return' : 'Purchase Return'}</button>)}
      </div>
      <SearchSelect label={mode === 'sale' ? 'Invoice' : 'Purchase'} value={invoiceId} options={docs} onChange={(id) => { setInvoiceId(id); setQuantities({}) }} placeholder={mode === 'sale' ? 'Select an invoice' : 'Select a purchase'} />
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {invoiceId && (
        <div className={`${cardCls} space-y-3`}>
          {(mode === 'sale' ? saleItems : purchaseItems).loading && rows.length === 0 ? <LoadingState />
            : rows.length === 0 ? <p className="text-sm text-neutral-500">Nothing returnable on this {mode === 'sale' ? 'invoice' : 'purchase'}.</p>
            : (
              <ul className="space-y-2">
                {rows.map((r) => (
                  <li key={r.key} className="rounded-lg border border-neutral-200 p-2 dark:border-neutral-800">
                    <p className="text-[15px] font-semibold">{r.product} <span className="text-xs font-normal text-neutral-500">Batch {r.batch}</span></p>
                    <div className="mt-1 flex items-center justify-between gap-2 text-xs text-neutral-500">
                      <span>{mode === 'sale' ? 'Sold' : 'Received'} {r.original} · Returned {r.returned || '—'} · Returnable <b className="text-neutral-900 dark:text-neutral-100">{r.returnable}</b></span>
                      <input className={`${inputCls} w-24 text-right`} type="number" inputMode="numeric" min="0" max={r.returnable} step="1" aria-label={`Return qty ${r.product} ${r.batch}`} disabled={r.returnable <= 0} value={quantities[r.key] ?? ''} onChange={(e) => setQuantities((p) => ({ ...p, [r.key]: clampQty(Number(e.target.value), r.returnable) }))} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm">Return Date<input className={inputCls} type="date" value={returnDate} onChange={(e) => setReturnDate(e.target.value)} /></label>
            <label className="block text-sm">Reason<input className={inputCls} placeholder="Optional" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          </div>
          {!online && <p className="text-xs text-neutral-500">You are offline. This is saved on this device and sent when you are back online.</p>}
          <div className="flex justify-end"><button className={btnPrimary} disabled={!hasQty || !can(record, 'acc_returns:create') || busy} onClick={() => void submit()}>{busy ? 'Saving...' : 'Record Return'}</button></div>
        </div>
      )}

      <h2 className="pt-2 text-sm font-medium">Recorded {mode} returns</h2>
      <FilterPanel activeCount={range.from || range.to ? 1 : 0}>
        <div className="grid grid-cols-2 gap-2">
          <input className={inputCls} type="date" aria-label="From date" value={range.from} max={range.to || undefined} onChange={(e) => setRange({ from: e.target.value, to: range.to && e.target.value > range.to ? e.target.value : range.to })} />
          <input className={inputCls} type="date" aria-label="To date" value={range.to} min={range.from || undefined} onChange={(e) => setRange({ ...range, to: e.target.value })} />
          <button className={`${btn} col-span-2`} disabled={!range.from && !range.to} onClick={() => setRange({ from: '', to: '' })}>Clear filters</button>
        </div>
      </FilterPanel>
      <dl className="grid grid-cols-3 gap-2">
        {([[`${mode === 'sale' ? 'Sale' : 'Purchase'} returns`, String(totals.count)], ['Total returned', money(totals.returned)], ['Cancelled by void', money(totals.cancelled)]] as const).map(([k, v]) => <div key={k} className={cardCls}><dt className="text-xs uppercase tracking-wide text-neutral-500">{k}</dt><dd className="text-lg font-semibold tabular-nums">{v}</dd></div>)}
      </dl>
      <DataNotice fromCache={history.fromCache} cachedAt={history.cachedAt} />
      {history.error && !history.data ? <ErrorState title="Failed to load returns" detail={history.error.message} onRetry={() => void history.refresh()} />
        : history.loading && !history.data ? <LoadingState />
        : list.length === 0 ? <EmptyState title="No returns recorded" />
        : (
          <ul className="space-y-2">
            {list.map((r) => (
              <li key={r.id} className={cardCls}>
                <button className="block w-full text-left" onClick={() => setDetail(r)}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[15px] font-semibold">{mode === 'sale' ? 'S' : 'P'}-Return {r.returnNumber ?? '—'}{r.kind === 'CANCELLATION' && <span className="ml-2 text-xs font-normal text-neutral-500">Cancelled by void</span>}</p>
                      <p className="text-neutral-500">{new Date(r.returnDate).toLocaleDateString()} · {mode === 'sale' ? (r.customerName ?? 'Walk-in') : (r.vendorName ?? '—')}</p>
                      <p className="text-xs text-neutral-500">{mode === 'sale' ? r.invoiceNumber : r.purchaseNumber} · {settlementLabel(r)}</p>
                      {r.reason && <p className="text-xs">{r.reason}</p>}
                    </div>
                    <b className="tabular-nums">{money(r.total ?? 0)}</b>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      {detail && <ReturnDetail kind={mode} r={detail} onClose={() => setDetail(null)} />}
    </section>
  )
}

function ReturnDetail({ kind, r, onClose }: { kind: ReturnKind; r: ReturnRecord; onClose: () => void }) {
  const docLink = kind === 'sale' ? (r.invoiceNumber ? <Link className="text-teal-700 hover:underline dark:text-teal-300" to={`/sales?open=${r.saleId}`}>{r.invoiceNumber}</Link> : '—') : (r.purchaseNumber ? <Link className="text-teal-700 hover:underline dark:text-teal-300" to={`/purchases?open=${r.purchaseId}`}>{r.purchaseNumber}</Link> : '—')
  const fields: [string, React.ReactNode][] = [
    [`${kind === 'sale' ? 'S' : 'P'}-Return ID`, r.returnNumber ?? '—'], [kind === 'sale' ? 'Customer' : 'Vendor', (kind === 'sale' ? r.customerName ?? 'Walk-in' : r.vendorName) ?? '—'],
    ['Date', new Date(r.returnDate).toLocaleDateString()], ['Amount', <b key="a" className="tabular-nums">{money(r.total ?? 0)}</b>],
    [kind === 'sale' ? 'Invoice' : 'Purchase', docLink], ['Settlement', settlementLabel(r)], ['Reason', r.reason || '—'], ['Notes', r.notes || '—'],
  ]
  type Line = { key: string; product: string; batchNumber?: string; quantity: number; condition?: string; total?: number }
  const lines: Line[] = r.items.flatMap((i): Line[] => kind === 'purchase'
    ? [{ key: `${i.productId}:${i.batchId}`, product: i.productName ?? '', batchNumber: i.batchNumber, quantity: i.quantity ?? 0, total: i.total }]
    : [...(i.batchAllocations ?? []).map((b) => ({ key: `${i.productId}:${b.batchId}`, product: i.productName ?? '', ...b })), ...(i.bonusAllocations ?? []).map((b) => ({ key: `${i.productId}:bonus:${b.batchId}`, product: `${i.productName ?? ''} (bonus)`, ...b }))])
  return (
    <Modal title={`${kind === 'sale' ? 'S' : 'P'}-Return ${r.returnNumber ?? ''}`} onClose={onClose} wide footer={<button className={btn} onClick={onClose}>Close</button>}>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">{fields.map(([k, v]) => <div key={k}><dt className="text-neutral-500">{k}</dt><dd>{v}</dd></div>)}</dl>
      <h3 className="text-sm font-medium">Returned items</h3>
      <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-300 text-sm dark:divide-neutral-800 dark:border-neutral-700">
        {lines.map((l) => <li key={l.key} className="flex items-center justify-between gap-2 px-3 py-2"><span className="min-w-0"><span className="block truncate">{l.product}</span><span className="text-xs text-neutral-500">Batch {l.batchNumber ?? '—'} · Qty {l.quantity}{l.condition ? ` · ${l.condition}` : ''}</span></span><span className="tabular-nums">{l.total != null ? money(l.total) : '—'}</span></li>)}
      </ul>
    </Modal>
  )
}
