import { FilterPanel, FilterToggle } from '@/components/ui/FilterPanel'
import { moneyAmount } from '@/lib/money'
import { useMemo, useState } from 'react'
import { ApiError } from '@/api/client'
import { useDialogDraft } from '@/lib/form-draft'
import { DraftNotice } from '@/components/ui/DraftNotice'
import { useAuth } from '@/auth/auth-store'
import { can } from '@/auth/permissions'
import { DataNotice } from '@/components/ui/DataNotice'
import { btn, btnDanger, btnPrimary, cardCls, inputCls, Modal } from '@/components/ui/Modal'
import { ReportButton } from '@/components/ui/ReportButton'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States'
import { useOnline } from '@/hooks/useOnline'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import { useBranchChoice, useBranchScope } from '../shared/branch'
import { assetTotals, disposalGainLoss, matchesAsset, SOURCE_LABEL, type AssetSource, type FixedAsset } from './assets-api'
import { Select } from '@/components/ui/Select'

const money = moneyAmount
const todayIso = () => new Date().toISOString().slice(0, 10)
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString()

export function FixedAssetsPage() {
  const { record } = useAuth()
  const scope = useBranchScope()
  const canCreate = can(record, 'acc_assets:create')
  const q = useApiQuery<FixedAsset[]>('/accounting/assets', scope ? { branchId: scope } : undefined)
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)
  const [disposing, setDisposing] = useState<FixedAsset | null>(null)
  const [viewingId, setViewingId] = useState<string | null>(null)
  const assets = q.data ?? []
  const shown = useMemo(() => assets.filter((a) => matchesAsset(a, search)), [assets, search])
  const totals = assetTotals(shown)
  const viewing = assets.find((a) => a.id === viewingId) ?? null

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h1 className="text-xl font-semibold">Fixed Assets</h1><p className="text-sm text-neutral-500">What you own that lasts, kept at cost until it is sold or written off.</p></div>
        <FilterToggle />
      </div>
      <div className="flex gap-2">
        <div className="flex flex-1 flex-wrap gap-2 [&>*]:flex-1">
          <ReportButton title="Fixed Assets" summary={[['Assets', shown.filter((a) => a.status === 'ACTIVE').length], ['Total cost', money(totals.cost)]]} totalColumns={['Cost']}
            rows={shown.map((a) => ({ 'Asset #': a.assetNumber ?? '', Asset: a.name, Purchased: new Date(a.purchaseDate).toLocaleDateString('en-CA'), Cost: money(a.cost), 'Gain / (loss) on sale': a.disposal ? money(a.disposal.gainLoss) : '', Status: a.status }))} />
          {canCreate && <button className={btnPrimary} onClick={() => setAdding(true)}>Add Asset</button>}
        </div>
      </div>
      <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />
      {q.error && !q.data ? <ErrorState title="Failed to load assets" detail={q.error.message} onRetry={() => void q.refresh()} />
        : q.loading && !q.data ? <LoadingState />
        : (
          <>
            <dl className="grid grid-cols-3 gap-2">
              {([['Assets', String(totals.count)], ['Total cost', money(totals.cost)], ['On the Balance Sheet', money(totals.cost), 'At cost']] as [string, string, string?][]).map(([k, v, h]) => <div key={k} className={cardCls}><dt className="text-xs uppercase tracking-wide text-neutral-500">{k}</dt><dd className="text-lg font-semibold tabular-nums">{v}</dd>{h && <p className="text-xs text-neutral-500">{h}</p>}</div>)}
            </dl>
            <FilterPanel activeCount={search ? 1 : 0}>
              <input className={inputCls} type="search" aria-label="Search assets" placeholder="Search assets..." value={search} onChange={(e) => setSearch(e.target.value)} />
            </FilterPanel>
            {shown.length === 0 ? <EmptyState title="No assets yet. Use Add Asset." /> : (
              <ul className="space-y-2">
                {shown.map((a) => (
                  <li key={a.id} className={cardCls}>
                    <button className="block w-full text-left" onClick={() => setViewingId(a.id)}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0"><p className="text-[15px] font-semibold">{a.name}</p><p className="text-neutral-500">Asset {a.assetNumber ?? '—'} · {fmtDate(a.purchaseDate)}</p>{a.disposal && <p className="text-xs text-neutral-500">{a.disposal.gainLoss >= 0 ? 'Gain' : 'Loss'} on sale: {money(Math.abs(a.disposal.gainLoss))}</p>}</div>
                        <div className="text-right"><b className="tabular-nums">{money(a.cost)}</b><p className="text-xs text-neutral-500">{a.status}</p></div>
                      </div>
                    </button>
                    {a.status === 'ACTIVE' && <button className={`${btn} mt-2`} disabled={!canCreate} onClick={() => setDisposing(a)}>Sell / write off</button>}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      {adding && <NewAsset defaultBranchId={scope} onClose={() => setAdding(false)} />}
      {viewing && <AssetDetail asset={viewing} onClose={() => setViewingId(null)} />}
      {disposing && <Dispose asset={disposing} onClose={() => setDisposing(null)} />}
    </section>
  )
}

function NewAsset({ defaultBranchId, onClose }: { defaultBranchId: string | null; onClose: () => void }) {
  const { record } = useAuth()
  const online = useOnline()
  const bc = useBranchChoice()
  const main = (record?.branches ?? []).find((b) => b.isMain && b.isActive) ?? bc.active[0]
  const [picked, setPicked] = useState(defaultBranchId ?? '')
  const branchId = bc.lockedBranchId ?? (picked || main?.id || '')
  const [name, setName] = useState('')
  const [cost, setCost] = useState('')
  const [purchaseDate, setPurchaseDate] = useState(todayIso())
  const [source, setSource] = useState<AssetSource>('CASH')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const draft = useDialogDraft('asset', true, { picked, name, cost, purchaseDate, source, notes },
    (d) => { setPicked(d.picked); setName(d.name); setCost(d.cost); setPurchaseDate(d.purchaseDate); setSource(d.source); setNotes(d.notes) },
    (d) => !d.name.trim() && !d.cost && !d.notes.trim())
  const discard = () => { draft.clear(); setPicked(defaultBranchId ?? ''); setName(''); setCost(''); setPurchaseDate(todayIso()); setSource('CASH'); setNotes('') }
  const canSave = !!branchId && name.trim() !== '' && Number(cost) > 0

  const save = async () => {
    setBusy(true); setError(null)
    try {
      await performWrite({ label: `Asset ${name.trim()}`, type: 'assets.create', entity: 'assets', request: { method: 'POST', path: '/accounting/assets', body: { branchId, name: name.trim(), cost: Number(cost), purchaseDate, source, notes: notes.trim() || undefined } } })
      draft.clear(); invalidateApi(); onClose()
    } catch (e) { setError(e instanceof ApiError ? e.message : (e as Error).message) } finally { setBusy(false) }
  }
  return (
    <Modal title="Add a Fixed Asset" onClose={() => !busy && onClose()} footer={<><button className={btn} disabled={busy} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={!canSave || busy} onClick={() => void save()}>{busy ? 'Saving...' : 'Add Asset'}</button></>}>
      {draft.resumed && <DraftNotice what="asset" onDiscard={discard} />}
      <p className="text-sm text-neutral-500">Something long-lived you own, such as a vehicle, a fridge or shop fittings.</p>
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!online && <p className="text-xs text-neutral-500">You are offline. This is saved on this device and sent when you are back online.</p>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-sm">Branch
          {bc.lockedBranchId ? <input className={inputCls} readOnly disabled value={(record?.branches ?? []).find((b) => b.id === branchId)?.name ?? ''} /> : <Select className={inputCls} aria-label="Branch" value={branchId} onChange={(e) => setPicked(e.target.value)}>{bc.active.map((b) => <option key={b.id} value={b.id}>{b.isMain ? `${b.name} (Main)` : b.name}</option>)}</Select>}
        </label>
        <label className="block text-sm">Asset name<input className={inputCls} placeholder="e.g. Delivery van" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="block text-sm">Cost<input className={inputCls} type="number" inputMode="decimal" min="0" step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} /></label>
        <label className="block text-sm">How it was paid<Select className={inputCls} value={source} onChange={(e) => setSource(e.target.value as AssetSource)}>{(Object.keys(SOURCE_LABEL) as AssetSource[]).map((s) => <option key={s} value={s}>{SOURCE_LABEL[s]}</option>)}</Select></label>
        <label className="block text-sm">Purchase date<input className={inputCls} type="date" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} /></label>
        <label className="block text-sm">Notes<input className={inputCls} placeholder="Optional" value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
      </div>
    </Modal>
  )
}

/** One asset: what it cost, how it was paid, and what happened if it was sold or written off. */
function AssetDetail({ asset, onClose }: { asset: FixedAsset; onClose: () => void }) {
  return (
    <Modal title={`Asset ${asset.assetNumber ?? ''} · ${asset.name}`} onClose={onClose} footer={<button className={btn} onClick={onClose}>Close</button>}>
      <dl className="grid grid-cols-2 gap-2">
        <div className={cardCls}><dt className="text-xs uppercase tracking-wide text-neutral-500">Cost</dt><dd className="text-lg font-semibold tabular-nums">{money(asset.cost)}</dd><p className="text-xs text-neutral-500">{fmtDate(asset.purchaseDate)} · {SOURCE_LABEL[asset.source]}</p></div>
        <div className={cardCls}><dt className="text-xs uppercase tracking-wide text-neutral-500">Book value</dt><dd className="text-lg font-semibold tabular-nums">{money(asset.bookValue)}</dd><p className="text-xs text-neutral-500">{asset.status === 'DISPOSED' ? 'Disposed of' : 'On the Balance Sheet'}</p></div>
      </dl>
      {asset.notes && <p className="text-sm text-neutral-500">Notes: {asset.notes}</p>}
      {asset.disposal && <p className="text-sm">{asset.disposal.proceeds > 0 ? 'Sold' : 'Written off'} on {fmtDate(asset.disposal.date)} for {money(asset.disposal.proceeds)}: {asset.disposal.gainLoss >= 0 ? 'gain' : 'loss'} of {money(Math.abs(asset.disposal.gainLoss))}.</p>}
    </Modal>
  )
}

function Dispose({ asset, onClose }: { asset: FixedAsset; onClose: () => void }) {
  const online = useOnline()
  const [proceeds, setProceeds] = useState('')
  const [date, setDate] = useState(todayIso())
  const [method, setMethod] = useState<'CASH' | 'BANK'>('CASH')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const gl = disposalGainLoss(asset.cost, Number(proceeds) || 0)
  const save = async () => {
    setBusy(true); setError(null)
    try {
      await performWrite({ label: `Dispose ${asset.name}`, type: 'assets.dispose', entity: 'assets', request: { method: 'POST', path: `/accounting/assets/${asset.id}/dispose`, body: { date, proceeds: Number(proceeds) || 0, method } } })
      invalidateApi(); onClose()
    } catch (e) { setError(e instanceof ApiError ? e.message : (e as Error).message) } finally { setBusy(false) }
  }
  return (
    <Modal title={`Sell or write off: ${asset.name}`} onClose={() => !busy && onClose()} footer={<><button className={btn} disabled={busy} onClick={onClose}>Cancel</button><button className={btnDanger} disabled={busy} onClick={() => void save()}>{busy ? 'Saving...' : 'Dispose Asset'}</button></>}>
      <p className="text-sm text-neutral-500">Cost: {money(asset.cost)}. Enter 0 for a write-off.</p>
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!online && <p className="text-xs text-neutral-500">You are offline. This is saved on this device and sent when you are back online.</p>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-sm">Sold for<input className={inputCls} type="number" inputMode="decimal" min="0" step="0.01" placeholder="0" value={proceeds} onChange={(e) => setProceeds(e.target.value)} /></label>
        <label className="block text-sm">Received in<Select className={inputCls} value={method} onChange={(e) => setMethod(e.target.value as 'CASH' | 'BANK')}><option value="CASH">Cash</option><option value="BANK">Bank</option></Select></label>
        <label className="block text-sm sm:col-span-2">Date<input className={inputCls} type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      </div>
      <p className="text-sm">{gl >= 0 ? 'Gain' : 'Loss'} on disposal: {money(Math.abs(gl))}</p>
    </Modal>
  )
}
