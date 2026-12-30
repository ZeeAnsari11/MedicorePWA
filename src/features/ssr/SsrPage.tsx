import { wholeAmount } from '@/lib/money'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { apiBlob } from '@/api/client'
import { useAuth } from '@/auth/auth-store'
import { can } from '@/auth/permissions'
import { FilterPanel, FilterToggle } from '@/components/ui/FilterPanel'
import { DataNotice } from '@/components/ui/DataNotice'
import { btn, cardCls, inputCls, Modal } from '@/components/ui/Modal'
import { MultiSelect } from '@/components/ui/MultiSelect'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States'
import { useOnline } from '@/hooks/useOnline'
import { useApiQuery } from '@/offline/query'
import { openPdf } from '../sales/openPdf'
import { useBranchScope } from '../shared/branch'
import { cellText, columnsFor, ssrColumnKeys, ssrParams, ssrPresets, ssrQuery, VIEWS, type SsrInvoice, type SsrReport, type SsrRow, type SsrView } from './ssr-api'
import { Select } from '@/components/ui/Select'

const money = wholeAmount
const errText = (e: unknown) => (e as Error).message

async function downloadFile(path: string, filename: string) {
  const url = URL.createObjectURL(await apiBlob(path))
  const a = document.createElement('a')
  a.href = url; a.download = filename
  document.body.appendChild(a); a.click(); document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

export function SsrPage() {
  const { record } = useAuth()
  const online = useOnline()
  const scope = useBranchScope()
  const presets = ssrPresets()
  const def = presets[4]
  const [from, setFrom] = useState(def.from)
  const [to, setTo] = useState(def.to)
  const [view, setView] = useState<SsrView>('manufacturer')
  const [sort, setSort] = useState('netSaleValue:desc')
  const [page, setPage] = useState(1)
  const [salesmen, setSalesmen] = useState<string[]>([])
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  // Ticked top-level rows of the current view: an export carries only these (none ticked: everything), as on the web.
  const [selected, setSelected] = useState<Set<string>>(new Set())
  // Product view only: the PDF is then the Product Summary (invoices per product) of the ticked products, as on the web.
  const [productSummary, setProductSummary] = useState(false)
  useEffect(() => { setSelected(new Set()); setProductSummary(false) }, [view])
  const [drill, setDrill] = useState<{ id: string; label: string } | null>(null)
  const [reportMenu, setReportMenu] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const invalid = from > to

  useEffect(() => { const t = setTimeout(() => { if (searchInput.trim() !== search) { setSearch(searchInput.trim()); setPage(1) } }, 300); return () => clearTimeout(t) }, [searchInput]) // eslint-disable-line react-hooks/exhaustive-deps

  const canPickBookers = can(record, 'sales:view_all')
  const bookers = useApiQuery<{ id: string; name: string }[]>(canPickBookers ? '/sales/order-bookers' : null)
  const params = ssrParams({ from, to, branchId: scope, salesmanIds: salesmen, view, sort, search, page })
  const q = useApiQuery<SsrReport>(invalid ? null : '/reports/ssr', params)
  const report = q.data
  const exportParams = { ...params, rowKeys: selected.size > 0 ? [...selected].join(',') : undefined, columns: report ? ssrColumnKeys(report).filter((k) => !hidden.has(k)).join(',') : undefined }
  const filters = { from, to, branchId: scope ?? undefined, salesmanIds: salesmen.join(',') || undefined }
  const activePreset = presets.find((p) => p.from === from && p.to === to)?.key
  const filtered = from !== def.from || to !== def.to || salesmen.length > 0 || !!searchInput

  const reset = () => { setFrom(def.from); setTo(def.to); setSalesmen([]); setSearchInput(''); setSearch(''); setPage(1) }
  const run = (fn: () => Promise<void>) => { setExportError(null); fn().catch((e) => setExportError(errText(e))) }
  const summaryPdf = view === 'product' && productSummary
  const exp = (format: 'xlsx' | 'csv' | 'pdf') => run(() => summaryPdf && format === 'pdf' ? openPdf(`/reports/ssr/product-summary?${ssrQuery({ ...filters, rowKeys: exportParams.rowKeys })}`) : format === 'pdf' ? openPdf(`/reports/ssr/export?${ssrQuery({ ...exportParams, format })}`) : downloadFile(`/reports/ssr/export?${ssrQuery({ ...exportParams, format })}`, `ssr-${from}-to-${to}.${format}`))

  return (
    <section className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div><h1 className="text-xl font-semibold">SSR</h1><p className="text-sm text-neutral-500">Secondary Sales Report: what was sold, by manufacturer, vendor and product.</p></div>
        <FilterToggle />
      </div>
      <div className="flex gap-2">
        <div className="relative flex flex-1 flex-wrap gap-2 [&>*]:flex-1">
          {can(record, 'ssr:export') && (
            <>
              <button className={btn} aria-haspopup="menu" aria-expanded={reportMenu} disabled={!report || invalid || !online} onClick={() => setReportMenu((o) => !o)}>Download Report</button>
              {reportMenu && (
                <div role="menu" className="absolute right-0 top-full z-20 mt-1 w-44 rounded-lg border border-neutral-300 bg-white p-1 shadow-lg dark:border-neutral-700 dark:bg-neutral-900">
                  {(['xlsx', 'csv', 'pdf'] as const).map((f) => (
                    <button key={f} role="menuitem" className="block min-h-11 w-full rounded-md px-3 text-left text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800" onClick={() => { setReportMenu(false); exp(f) }}>{f === 'xlsx' ? 'Excel (.xlsx)' : f === 'csv' ? 'CSV' : summaryPdf ? 'Product Summary (PDF)' : 'PDF'}</button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
      {exportError && <p role="alert" className="text-sm text-red-600">{exportError}</p>}

      <FilterPanel activeCount={filtered ? 1 : 0}>
      <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Period">
        {presets.map((p) => <button key={p.key} aria-pressed={activePreset === p.key} className={`shrink-0 rounded-full border px-3 py-1 text-sm ${activePreset === p.key ? 'border-teal-700 bg-teal-700 text-white' : 'border-neutral-300 text-neutral-600 dark:border-neutral-700 dark:text-neutral-400'}`} onClick={() => { setFrom(p.from); setTo(p.to); setPage(1) }}>{p.label}</button>)}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <input className={inputCls} type="date" aria-label="From date" value={from} max={to} onChange={(e) => { setFrom(e.target.value); if (e.target.value > to) setTo(e.target.value); setPage(1) }} />
        <input className={inputCls} type="date" aria-label="To date" value={to} min={from} onChange={(e) => { setTo(e.target.value); setPage(1) }} />
        {canPickBookers && <div className="col-span-2"><MultiSelect label="Order Booker" allLabel="All order bookers" selectAll={false} options={(bookers.data ?? []).map((o) => ({ value: o.id, label: o.name }))} value={salesmen} onChange={(v) => { setSalesmen(v); setPage(1) }} /></div>}
        <button className={`${btn} col-span-2`} disabled={!filtered} onClick={reset}>Clear filters</button>
      </div>
      </FilterPanel>

      {invalid && <p role="alert" className="text-sm text-red-600">The From date must be on or before the To date.</p>}
      <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />
      {report?.warnings.map((w) => <p key={w} className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm dark:border-amber-800 dark:bg-amber-950">{w}</p>)}
      {invalid ? null : q.error && !q.data ? <ErrorState title="Failed to load the SSR" detail={q.error.message} onRetry={() => void q.refresh()} />
        : !report ? <LoadingState />
        : (
          <>
            {view === 'product' && can(record, 'ssr:export') && (
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 size-4" checked={productSummary} onChange={(e) => setProductSummary(e.target.checked)} />
                <span>Product Summary<span className="block text-xs text-neutral-500">{productSummary ? (selected.size > 0 ? `PDF gives the invoices of the ${selected.size} ticked product${selected.size === 1 ? '' : 's'}.` : 'Tick products in the list, or download for every product sold.') : 'Tick to get invoices per product instead of the SSR sheet.'}</span></span>
              </label>
            )}
            <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="View">
              {VIEWS.map((v) => <button key={v.key} role="tab" aria-selected={view === v.key} className={`shrink-0 rounded-full border px-3 py-1 text-sm ${view === v.key ? 'border-teal-700 bg-teal-700 text-white' : 'border-neutral-300 text-neutral-600 dark:border-neutral-700 dark:text-neutral-400'}`} onClick={() => { setView(v.key); setPage(1) }}>{v.label}</button>)}
            </div>
            <Controls report={report} search={searchInput} onSearch={setSearchInput} sort={sort} onSort={(s) => { setSort(s); setPage(1) }} hidden={hidden} onHidden={setHidden} />
            {report.rows.length === 0 ? <EmptyState title={search ? `No results for "${search}".` : 'No sales found for these filters.'} /> : (
              <>
                <ul className="space-y-2">{report.rows.map((r) => <RowCard key={`${r.kind}:${r.key}`} row={r} depth={0} report={report} hidden={hidden} ticked={selected.has(r.key)} onTick={() => setSelected((p) => { const n = new Set(p); if (n.has(r.key)) n.delete(r.key); else n.add(r.key); return n })} onInvoices={(id, label) => setDrill({ id, label })} />)}</ul>
                <div className={`${cardCls} border-2`}><p className="mb-1 font-semibold">{search ? 'Total (matching search)' : 'Grand total'}</p><Cells row={report.totals} report={report} hidden={hidden} /></div>
              </>
            )}
            {view === 'product' && Math.ceil(report.totalRows / report.pageSize) > 1 && (
              <div className="flex items-center justify-end gap-2 text-sm">
                <span className="text-neutral-500">Page {report.page} of {Math.ceil(report.totalRows / report.pageSize)} ({report.totalRows} products)</span>
                <button className={btn} disabled={report.page <= 1} onClick={() => setPage(report.page - 1)}>Previous</button>
                <button className={btn} disabled={report.page >= Math.ceil(report.totalRows / report.pageSize)} onClick={() => setPage(report.page + 1)}>Next</button>
              </div>
            )}
            <p className="text-xs text-neutral-500">
              {report.returnsAttribution === 'RETURN_DATE' ? 'Returns are counted on the date they were made.' : 'Returns are counted against the original sale date.'} Gross Sale is units sold less units returned; Net Sale Value includes tax. Pur Qty is net receipts (purchases less cancellations and returns, plus manual stock adjustments). Rate (TP) is the selling price. Bonus is the free units given (less any returned). Opening and Closing are rebuilt from stock movements. Dates are Pakistan time.
            </p>
          </>
        )}
      {drill && <Drilldown product={drill} params={filters} onClose={() => setDrill(null)} />}
    </section>
  )
}

/** Search, sort and the Columns menu (which also decides the columns of an export). */
function Controls({ report, search, onSearch, sort, onSort, hidden, onHidden }: { report: SsrReport; search: string; onSearch: (v: string) => void; sort: string; onSort: (s: string) => void; hidden: Set<string>; onHidden: (h: Set<string>) => void }) {
  const [open, setOpen] = useState(false)
  const cols = columnsFor(report)
  const [field, dir] = sort.split(':')
  const sortable = cols.filter((c) => c.sortKey)
  return (
    <div className="space-y-2">
      <input className={inputCls} type="search" aria-label="Search in table" placeholder="Search in table..." value={search} onChange={(e) => onSearch(e.target.value)} />
      <div className="grid grid-cols-[1fr_auto_auto] gap-2">
        <Select className={inputCls} aria-label="Sort by" value={field} onChange={(e) => onSort(`${e.target.value}:desc`)}>{sortable.map((c) => <option key={c.key} value={c.sortKey}>Sort: {c.label}</option>)}</Select>
        <button className={btn} aria-label={dir === 'asc' ? 'Ascending' : 'Descending'} onClick={() => onSort(`${field}:${dir === 'asc' ? 'desc' : 'asc'}`)}>{dir === 'asc' ? '▲' : '▼'}</button>
        <button className={btn} aria-expanded={open} onClick={() => setOpen((o) => !o)}>Columns</button>
      </div>
      {open && (
        <div className="grid grid-cols-2 gap-1 rounded-lg border border-neutral-300 p-2 text-sm dark:border-neutral-700">
          {cols.map((c) => <label key={c.key} className="flex items-center gap-2"><input type="checkbox" checked={!hidden.has(c.key)} onChange={() => { const n = new Set(hidden); if (n.has(c.key)) n.delete(c.key); else n.add(c.key); onHidden(n) }} />{c.label}</label>)}
        </div>
      )}
    </div>
  )
}

/** The visible columns of a row as a label / value grid. */
function Cells({ row, report, hidden }: { row: SsrRow; report: SsrReport; hidden: Set<string> }) {
  const cols = columnsFor(report).filter((c) => !hidden.has(c.key))
  return <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-3">{cols.map((c) => { const v = cellText(c.key, row); return v ? <div key={c.key} className="flex justify-between gap-2"><dt className="text-neutral-500">{c.label}</dt><dd className={`tabular-nums ${c.key === 'netSaleValue' ? 'font-bold' : ''}`}>{v}</dd></div> : null })}</dl>
}

function RowCard({ row, depth, report, hidden, onInvoices, ticked, onTick }: { row: SsrRow; depth: number; report: SsrReport; hidden: Set<string>; onInvoices: (id: string, label: string) => void; ticked?: boolean; onTick?: () => void }) {
  const [open, setOpen] = useState(false)
  const subs = [...(row.children ?? []), ...(row.batches ?? [])]
  return (
    <li style={{ marginLeft: depth * 12 }}>
      <div className={`${cardCls} ${depth === 0 ? 'bg-neutral-50 dark:bg-neutral-900' : ''}`}>
        <div className="mb-1 flex items-center justify-between gap-2">
          <p className={`flex min-w-0 items-center gap-2 font-medium ${row.kind === 'batch' ? 'text-neutral-500' : ''}`}>
            {onTick && <input type="checkbox" className="size-5 shrink-0" aria-label={`Include ${row.label} in the export`} checked={!!ticked} onChange={onTick} />}
            <span className="min-w-0">{row.kind === 'batch' ? `Batch ${row.label}` : row.label}</span>
          </p>
          <span className="flex shrink-0 gap-1">
            {row.kind === 'product' && <button className={btn} aria-label={`Show invoices of ${row.label}`} onClick={() => onInvoices(row.key, row.label)}>Invoices</button>}
            {subs.length > 0 && <button className={btn} aria-expanded={open} aria-label={`${open ? 'Collapse' : 'Expand'} ${row.label}`} onClick={() => setOpen((o) => !o)}>{open ? '−' : '+'}</button>}
          </span>
        </div>
        <Cells row={row} report={report} hidden={hidden} />
      </div>
      {open && (
        <ul className="mt-2 space-y-2">
          {row.children?.map((c) => <RowCard key={`${c.kind}:${c.key}`} row={c} depth={depth + 1} report={report} hidden={hidden} onInvoices={onInvoices} />)}
          {row.batches && row.batches.length > 0 && <li className="pl-3 text-xs font-semibold uppercase tracking-wide text-neutral-500">Batches</li>}
          {row.batches?.map((c) => <RowCard key={`${c.kind}:${c.key}`} row={c} depth={depth + 1} report={report} hidden={hidden} onInvoices={onInvoices} />)}
        </ul>
      )}
    </li>
  )
}

function Drilldown({ product, params, onClose }: { product: { id: string; label: string }; params: Record<string, string | undefined>; onClose: () => void }) {
  const q = useApiQuery<SsrInvoice[]>(`/reports/ssr/product/${product.id}/invoices`, params)
  const invoices = q.data ?? []
  return (
    <Modal title={`Invoices: ${product.label}`} onClose={onClose} wide footer={<button className={btn} onClick={onClose}>Close</button>}>
      {q.loading && !q.data ? <LoadingState /> : q.error && !q.data ? <ErrorState title="Failed to load invoices" detail={q.error.message} onRetry={() => void q.refresh()} />
        : invoices.length === 0 ? <p className="text-sm text-neutral-500">No invoices for these filters.</p>
        : (
          <ul className="divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
            {invoices.map((i) => (
              <li key={i.id} className="py-2">
                <div className="flex items-start justify-between gap-2"><p><Link className="text-teal-700 hover:underline dark:text-teal-300" to={`/sales?open=${i.id}`}>{i.invoiceNumber}</Link>{i.voided && <span className="ml-2 rounded-full bg-neutral-200 px-2 text-xs dark:bg-neutral-800">Voided</span>}</p><b className="tabular-nums">{money(i.value)}</b></div>
                <p className="text-neutral-500">{new Date(i.date).toLocaleDateString('en-GB')} · {i.customerName}</p>
                <p className="text-xs text-neutral-500">Units {i.unitsSold}{i.batches.length ? ` · ${i.batches.map((b) => `${b.batchNumber} (${b.quantity})`).join(', ')}` : ''}{i.unitsReturned ? ` · Returned ${i.unitsReturned} (${money(i.returnsValue)})` : ''}</p>
              </li>
            ))}
          </ul>
        )}
    </Modal>
  )
}
