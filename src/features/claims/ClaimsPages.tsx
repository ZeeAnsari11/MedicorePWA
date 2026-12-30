import { roundMoney, moneyAmount } from '@/lib/money'
import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router'
import { ApiError, apiBlob } from '@/api/client'
import { useAuth } from '@/auth/auth-store'
import { can } from '@/auth/permissions'
import { FilterPanel, FilterToggle } from '@/components/ui/FilterPanel'
import { DataNotice } from '@/components/ui/DataNotice'
import { btn, btnPrimary, cardCls, inputCls } from '@/components/ui/Modal'
import { SearchSelect } from '@/components/ui/SearchSelect'
import { ReportButton } from '@/components/ui/ReportButton'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States'
import { useOnline } from '@/hooks/useOnline'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import { openPdf } from '../sales/openPdf'
import { useBranchScope } from '../shared/branch'
import { CLAIM_TEXT, claimCellLabel, claimsBase, claimToast, isPickable, PRESETS, reportQuery, selectedRows, type ClaimCreated, type ClaimDetail, type ClaimFilters, type ClaimKind, type ClaimReport, type ClaimStatus, type ClaimSummary } from './claims-api'
import { Select } from '@/components/ui/Select'
import { formatPacking } from '@/lib/packing'

const ALL = '__all__'
const money = (n?: number) => (n === undefined ? '—' : moneyAmount(n))
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { timeZone: 'Asia/Karachi' })
const errText = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error).message)
const qs = (o: Record<string, string>) => new URLSearchParams(o).toString()

/** Saves a blob as a file (Excel exports). */
async function downloadFile(path: string, filename: string) {
  const url = URL.createObjectURL(await apiBlob(path))
  const a = document.createElement('a')
  a.href = url; a.download = filename
  document.body.appendChild(a); a.click(); document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

function Stats({ items }: { items: [string, string, string?][] }) {
  return <dl className="grid grid-cols-2 gap-2 xl:grid-cols-4">{items.map(([k, v, h]) => <div key={k} className={cardCls}><dt className="text-xs uppercase tracking-wide text-neutral-500">{k}</dt><dd className="text-xl font-semibold tabular-nums">{v}</dd>{h && <p className="text-xs text-neutral-500">{h}</p>}</div>)}</dl>
}

/** PDF / Excel buttons of a report or claim; they need a connection. */
function ExportButtons({ pdfPath, xlsxPath, filename, disabled }: { pdfPath: string; xlsxPath: string; filename: string; disabled?: boolean }) {
  const [error, setError] = useState<string | null>(null)
  const run = (fn: () => Promise<void>) => { setError(null); fn().catch((e) => setError(errText(e))) }
  const [open, setOpen] = useState(false)
  return (
    <div className="relative">
      <button className={btn} aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={() => setOpen((o) => !o)}>Download Report</button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-20 mt-1 w-44 rounded-lg border border-neutral-300 bg-white p-1 shadow-lg dark:border-neutral-700 dark:bg-neutral-900">
          <button role="menuitem" className="block min-h-11 w-full rounded-md px-3 text-left text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800" onClick={() => { setOpen(false); run(() => openPdf(pdfPath)) }}>PDF</button>
          <button role="menuitem" className="block min-h-11 w-full rounded-md px-3 text-left text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800" onClick={() => { setOpen(false); run(() => downloadFile(xlsxPath, `${filename}.xlsx`)) }}>Excel (.xlsx)</button>
        </div>
      )}
      {error && <p role="alert" className="absolute right-0 mt-1 w-48 text-xs text-red-600">{error}</p>}
    </div>
  )
}

export function ClaimReportPage({ kind }: { kind: ClaimKind }) {
  const { record } = useAuth()
  const online = useOnline()
  const scope = useBranchScope()
  const t = CLAIM_TEXT[kind]
  const base = claimsBase(kind)
  const presets = PRESETS()
  const def = presets[3]
  const [from, setFrom] = useState(def.from)
  const [to, setTo] = useState(def.to)
  const [manufacturerId, setManufacturerId] = useState('')
  const [productId, setProductId] = useState('')
  const [status, setStatus] = useState<ClaimStatus>('unclaimed')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const invalid = from > to
  const canMark = can(record, `${t.permission}:update`)
  const query = reportQuery({ from, to, branchId: scope, manufacturerId, productId, status })
  const filters = useApiQuery<ClaimFilters>(`${base}/filters`, scope ? { branchId: scope } : undefined)
  const q = useApiQuery<ClaimReport>(invalid ? null : base, query)
  const report = q.data
  const rows = report?.rows ?? []
  const selected = useMemo(() => selectedRows(kind, rows, picked), [kind, rows, picked])
  const withValues = kind === 'bonus' && !!report?.canViewCost
  const activePreset = presets.find((p) => p.from === from && p.to === to)?.key
  const filtered = from !== def.from || to !== def.to || !!manufacturerId || !!productId || status !== 'unclaimed'

  const toggle = (key: string) => setPicked((p) => { const n = new Set(p); if (n.has(key)) n.delete(key); else n.add(key); return n })
  const mark = async () => {
    setBusy(true); setError(null); setDone(null)
    try {
      const r = await performWrite<ClaimCreated>({ label: `Mark ${selected.length} line(s) as claimed`, type: `claim-${kind}.create`, entity: `claim-${kind}`, request: { method: 'POST', path: `${base}/claims${scope ? `?branchId=${scope}` : ''}`, body: { keys: selected.map((x) => x.key) } } })
      invalidateApi(); setPicked(new Set())
      if (r.status === 'done') setDone(claimToast(kind, r.data))
    } catch (e) { setError(errText(e)) } finally { setBusy(false) }
  }

  const products = (filters.data?.products ?? []).filter((p) => !manufacturerId || p.manufacturerId === manufacturerId)
  const groups = report?.groups ?? []

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h1 className="text-xl font-semibold">{t.title}</h1><p className="text-sm text-neutral-500">{t.description}</p></div>
        <FilterToggle />
      </div>
      <div className="flex gap-2">
        <div className="flex flex-1 flex-wrap items-center gap-2 [&>*]:flex-1">
          <Link className={`${btn} text-center`} to={`${base}/claims`}>Claims</Link>
          {can(record, `${t.permission}:export`) && <ExportButtons disabled={!report || invalid} pdfPath={`${base}/export?${qs({ ...query, format: 'pdf' })}`} xlsxPath={`${base}/export?${qs({ ...query, format: 'xlsx' })}`} filename={`claim-${kind}-${from}-to-${to}`} />}
        </div>
      </div>

      <FilterPanel activeCount={filtered ? 1 : 0}>
      <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Period">
        {presets.map((p) => <button key={p.key} aria-pressed={activePreset === p.key} className={`shrink-0 rounded-full border px-3 py-1 text-sm ${activePreset === p.key ? 'border-teal-700 bg-teal-700 text-white' : 'border-neutral-300 text-neutral-600 dark:border-neutral-700 dark:text-neutral-400'}`} onClick={() => { setFrom(p.from); setTo(p.to) }}>{p.label}</button>)}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <input className={inputCls} type="date" aria-label="From date" value={from} max={to} onChange={(e) => { setFrom(e.target.value); if (e.target.value > to) setTo(e.target.value) }} />
        <input className={inputCls} type="date" aria-label="To date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        <Select className={inputCls} aria-label="Manufacturer" value={manufacturerId || ALL} onChange={(e) => { setManufacturerId(e.target.value === ALL ? '' : e.target.value); setProductId('') }}><option value={ALL}>All manufacturers</option>{(filters.data?.manufacturers ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select>
        <Select className={inputCls} aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as ClaimStatus)}><option value="unclaimed">Unclaimed</option><option value="claimed">Claimed</option><option value="all">All</option></Select>
        <div className="col-span-2"><SearchSelect label="Product" value={productId || ALL} options={[{ value: ALL, label: 'All products' }, ...products.map((p) => ({ value: p.id, label: p.packing ? `${p.name} · ${formatPacking(p.packing)}` : p.name }))]} onChange={(v) => setProductId(v === ALL ? '' : v)} placeholder="All products" /></div>
        <button className={`${btn} col-span-2`} disabled={!filtered} onClick={() => { setFrom(def.from); setTo(def.to); setManufacturerId(''); setProductId(''); setStatus('unclaimed') }}>Clear filters</button>
      </div>
      </FilterPanel>

      {invalid && <p role="alert" className="text-sm text-red-600">The From date must be on or before the To date.</p>}
      <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {done && <p role="status" className="text-sm text-green-700 dark:text-green-400">{done}</p>}
      {invalid ? null : q.error && !q.data ? <ErrorState title={`Failed to load ${t.title.toLowerCase()}`} detail={q.error.message} onRetry={() => void q.refresh()} />
        : !report ? <LoadingState />
        : (
          <>
            <Stats items={kind === 'bonus'
              ? [['Bonus units', String(report.totals.quantity)], ...(withValues ? [['Value at CP', money(report.totals.valueCp), 'What the free units cost'] as [string, string, string], ['Value at TP', money(report.totals.valueTp)] as [string, string]] : []), ['Manufacturers', String(groups.length)]]
              : [['Units with discount', String(report.totals.quantity)], ['Discount to claim', money(report.totals.amount), 'Given to customers on these lines']]} />
            {canMark && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-neutral-500">{selected.length > 0 ? `${selected.length} line${selected.length === 1 ? '' : 's'} selected` : 'Tick the lines you are claiming, then mark them as claimed.'}</p>
                <button className={btnPrimary} disabled={selected.length === 0 || busy} onClick={() => void mark()}>{busy ? 'Saving...' : 'Mark as claimed'}</button>
              </div>
            )}
            {!online && canMark && <p className="text-xs text-neutral-500">You are offline. This is saved on this device and sent when you are back online.</p>}
            {rows.length === 0 ? <EmptyState title={t.none} /> : (
              <div className="space-y-4">
                {groups.map((g) => (
                  <div key={g.manufacturerId ?? 'none'} className="space-y-2">
                    <h2 className="flex flex-wrap items-baseline justify-between gap-2 text-sm font-semibold"><span>{g.manufacturerName}</span><span className="font-normal text-neutral-500">{kind === 'bonus' ? `${g.quantity} units${withValues ? ` · CP ${money(g.valueCp)} · TP ${money(g.valueTp)}` : ''}` : `${g.quantity} units · ${money(g.amount)}`}</span></h2>
                    <ul className="space-y-2">
                      {rows.filter((r) => (r.manufacturerId ?? '') === (g.manufacturerId ?? '')).map((r) => (
                        <li key={r.key} className={`${cardCls} flex gap-3`}>
                          {canMark && <input type="checkbox" className="mt-1 size-5 shrink-0" disabled={!isPickable(kind, r)} checked={picked.has(r.key)} onChange={() => toggle(r.key)} aria-label={`Select invoice ${r.invoiceNumber}`} />}
                          <div className="min-w-0 flex-1 text-sm">
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-[15px] font-semibold">{r.productName}{r.packing && <span className="ml-1 text-xs font-normal text-neutral-500">{formatPacking(r.packing)}</span>}</p>
                              <b className="tabular-nums">{kind === 'bonus' ? <><span className="mr-1 text-xs font-normal text-neutral-500">Claimable qty</span>{r.quantity}</> : money(r.amount)}</b>
                            </div>
                            <p className="text-neutral-500">{r.invoiceNumber} · {fmtDate(r.saleDate)} · {r.customerName ?? 'Walk-in'}</p>
                            <p className="text-xs text-neutral-500">Batch {r.batchNumber}{r.expiry ? ` · Exp ${fmtDate(r.expiry)}` : ''}{r.vendors.length ? ` · ${r.vendors.join(', ')}` : ''}</p>
                            <p className="text-xs text-neutral-500">
                              {kind === 'bonus' ? `Given ${r.given ?? 0}${r.covered ? ` · Covered by vendor ${r.covered}` : ''}${withValues ? ` · CP ${money(r.cp)} (${money(r.valueCp)}) · TP ${money(r.tp)} (${money(r.valueTp)})` : ''}` : `Qty ${r.quantity} · Rate ${money(r.unitPrice)} · Disc ${r.discountPercent ?? 0}%`}
                            </p>
                            <p className="text-xs">{r.claimNumber === undefined ? <span className="text-neutral-500">{claimCellLabel(kind, r)}</span> : <Link className="font-medium text-teal-700 hover:underline dark:text-teal-300" to={`${base}/claims/${r.claimNumber}`}>Claim #{r.claimNumber}</Link>}</p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
                {groups.length > 1 && <p className="rounded-md bg-neutral-100 px-3 py-2 text-sm font-semibold dark:bg-neutral-900">Grand Total · {report.totals.quantity}{kind === 'discount' ? ` · ${money(report.totals.amount)}` : withValues ? ` · CP ${money(report.totals.valueCp)} · TP ${money(report.totals.valueTp)}` : ''}</p>}
              </div>
            )}
          </>
        )}
    </section>
  )
}

export function ClaimsListPage({ kind }: { kind: ClaimKind }) {
  const scope = useBranchScope()
  const t = CLAIM_TEXT[kind]
  const base = claimsBase(kind)
  const [range, setRange] = useState({ from: '', to: '' })
  const q = useApiQuery<ClaimSummary[]>(`${base}/claims`, scope ? { branchId: scope } : undefined)
  const day = (c: ClaimSummary) => new Date(c.createdAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' })
  const claims = useMemo(() => (q.data ?? []).filter((c) => (!range.from || day(c) >= range.from) && (!range.to || day(c) <= range.to)), [q.data, range])
  const withValues = claims.some((c) => c.valueCp !== undefined)
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><Link className="text-sm text-teal-700 hover:underline dark:text-teal-300" to={base}>← Back to {t.title}</Link><h1 className="text-xl font-semibold">{t.title}s</h1><p className="text-sm text-neutral-500">Every claim made against a manufacturer. Open one to see its lines.</p></div>
        <ReportButton title={`${t.title}s`} subtitle={range.from || range.to ? `${range.from || 'start'} to ${range.to || 'today'}` : 'All dates'}
          rows={claims.map((c) => ({ 'Claim #': c.claimNumber, Date: day(c), Manufacturer: c.manufacturerName, Lines: c.lines, [`${t.title.replace(' Claim', '')} qty`]: c.quantity, ...(withValues ? { 'Value at CP': roundMoney(c.valueCp ?? 0), 'Value at TP': roundMoney(c.valueTp ?? 0) } : {}), Note: c.note ?? '' }))} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <input className={inputCls} type="date" aria-label="From date" value={range.from} max={range.to || undefined} onChange={(e) => setRange({ from: e.target.value, to: range.to && e.target.value > range.to ? e.target.value : range.to })} />
        <input className={inputCls} type="date" aria-label="To date" value={range.to} min={range.from || undefined} onChange={(e) => setRange({ ...range, to: e.target.value })} />
      </div>
      <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />
      {q.error && !q.data ? <ErrorState title="Failed to load claims" detail={q.error.message} onRetry={() => void q.refresh()} />
        : q.loading && !q.data ? <LoadingState />
        : claims.length === 0 ? <EmptyState title="No claims yet." />
        : (
          <ul className="space-y-2">
            {claims.map((c) => (
              <li key={c.claimNumber} className={cardCls}>
                <Link className="block" to={`${base}/claims/${c.claimNumber}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0"><p className="font-medium text-teal-700 dark:text-teal-300">Claim #{c.claimNumber}</p><p className="text-neutral-500">{fmtDate(c.createdAt)} · {c.manufacturerName}</p><p className="text-xs text-neutral-500">{c.lines} line{c.lines === 1 ? '' : 's'}{c.note ? ` · ${c.note}` : ''}</p></div>
                    <div className="text-right tabular-nums"><b>{kind === 'bonus' ? `Bonus qty ${c.quantity}` : money(c.amount)}</b>{kind === 'bonus' && withValues && <p className="text-xs text-neutral-500">CP {money(c.valueCp)} · TP {money(c.valueTp)}</p>}{kind === 'discount' && <p className="text-xs text-neutral-500">{c.quantity} units</p>}</div>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
    </section>
  )
}

export function ClaimDetailPage({ kind }: { kind: ClaimKind }) {
  const { record } = useAuth()
  const { claimNumber } = useParams<{ claimNumber: string }>()
  const scope = useBranchScope()
  const t = CLAIM_TEXT[kind]
  const base = claimsBase(kind)
  const n = Number(claimNumber)
  const q = useApiQuery<ClaimDetail>(Number.isInteger(n) ? `${base}/claims/${n}` : null, scope ? { branchId: scope } : undefined)
  const claim = q.data
  const withValues = kind === 'bonus' && !!claim?.canViewCost
  const exportQs = (format: string) => qs({ format, ...(scope ? { branchId: scope } : {}) })
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><Link className="text-sm text-teal-700 hover:underline dark:text-teal-300" to={`${base}/claims`}>← Back to Claims</Link><h1 className="text-xl font-semibold">{t.title} #{claimNumber}</h1>{claim && <p className="text-sm text-neutral-500">{claim.manufacturerName} · {fmtDate(claim.createdAt)}</p>}</div>
        {can(record, `${t.permission}:export`) && <ExportButtons disabled={!claim} pdfPath={`${base}/claims/${n}/export?${exportQs('pdf')}`} xlsxPath={`${base}/claims/${n}/export?${exportQs('xlsx')}`} filename={`claim-${n}`} />}
      </div>
      <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />
      {q.error && !q.data ? <ErrorState title="Failed to load the claim" detail={q.error.message} onRetry={() => void q.refresh()} />
        : !claim ? <LoadingState />
        : (
          <>
            {claim.note && <p className="text-sm text-neutral-500">Note: {claim.note}</p>}
            <ul className="space-y-2">
              {claim.items.map((i, k) => (
                <li key={`${i.invoiceNumber}-${i.batchNumber}-${k}`} className={`${cardCls} text-sm`}>
                  <div className="flex items-start justify-between gap-2"><p className="text-[15px] font-semibold">{i.productName}{i.packing && <span className="ml-1 text-xs font-normal text-neutral-500">{formatPacking(i.packing)}</span>}</p><b className="tabular-nums">{kind === 'bonus' ? <><span className="mr-1 text-xs font-normal text-neutral-500">Bonus qty</span>{i.quantity}</> : money(i.amount)}</b></div>
                  <p className="text-neutral-500">{i.invoiceNumber}{i.saleDate ? ` · ${fmtDate(i.saleDate)}` : ''} · {i.customerName ?? 'Walk-in'}</p>
                  <p className="text-xs text-neutral-500">Batch {i.batchNumber}{i.expiry ? ` · Exp ${fmtDate(i.expiry)}` : ''}{i.vendors.length ? ` · ${i.vendors.join(', ')}` : ''}</p>
                  <p className="text-xs text-neutral-500">{kind === 'bonus' ? (withValues ? `CP ${money(i.cp)} (${money(i.valueCp)}) · TP ${money(i.tp)} (${money(i.valueTp)})` : '') : `Qty ${i.quantity} · Disc ${i.discountPercent ?? '—'}%`}</p>
                </li>
              ))}
            </ul>
            <p className="rounded-md bg-neutral-100 px-3 py-2 text-sm font-semibold dark:bg-neutral-900">Total · {claim.quantity}{kind === 'discount' ? ` · ${money(claim.amount)}` : withValues ? ` · CP ${money(claim.valueCp)} · TP ${money(claim.valueTp)}` : ''}</p>
          </>
        )}
    </section>
  )
}
