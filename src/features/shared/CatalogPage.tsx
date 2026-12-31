import { FilterPanel, FilterToggle } from '@/components/ui/FilterPanel'
import { MultiSelect, type MultiOption } from '@/components/ui/MultiSelect'
import { matchesStatus, StatusFilterSelect, type StatusFilter } from '@/components/ui/StatusFilter'
import { useMemo, useState, type ReactNode } from 'react'
import { useAuth } from '@/auth/auth-store'
import { can } from '@/auth/permissions'
import { DataNotice } from '@/components/ui/DataNotice'
import { btn, btnDanger, btnPrimary, cardCls, inputCls, Modal } from '@/components/ui/Modal'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States'
import { useOnline } from '@/hooks/useOnline'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import { ReportButton } from '@/components/ui/ReportButton'
import type { ReportRow } from '@/lib/report-export'
import { useBranchScope } from './branch'
import { FormDialog, type Field, type Values } from './FormDialog'

type Row = { id: string; isActive?: boolean }

export type CatalogConfig<T extends Row> = {
  title: string
  subtitle: string
  noun: string
  /** Text of the create button when it is not `New <noun>`. */
  newLabel?: string
  /** Keep an unfinished create form as a draft (the web does this for vendors and manufacturers). */
  draft?: boolean
  listPath: string
  readKey: string
  createKey: string
  updateKey: string
  removeKey?: string
  searchText: (r: T) => string
  /** Text the search box matches when it covers more than `searchText` (which also orders the list). */
  searchFields?: (r: T) => string
  /** Label of a "balances as of" date that re-reads the list as it stood on that day (the web's vendors screen). */
  asOfLabel?: string
  /** A tick box on every row: the report then carries only the ticked rows (none ticked: all shown). */
  selectable?: boolean
  /** Summary boxes over the rows shown. */
  summary?: (rows: T[]) => [string, string][]
  /** Columns the report adds up in a total row. */
  reportTotalColumns?: string[]
  /** A tick-list filter (e.g. vendors by the rate they are bought at): a row stays when it matches any ticked value; none ticked keeps all. */
  extraFilter?: { label: string; allLabel: string; options: MultiOption[]; matches: (r: T, ticked: string[]) => boolean }
  /** Web shows a branch's rows (and, for manufacturers, hides branch-less ones) when a branch is selected. */
  matchesBranch?: (r: T, branch: string) => boolean
  card: (r: T) => ReactNode
  /** Download Report rows for what is on screen (the filtered list). */
  report?: (rows: T[]) => ReportRow[]
  fields: (mode: 'create' | 'edit', row: T | undefined) => Field[]
  initial: (row: T | undefined, defaultBranchId: string) => Values
  createBody: (v: Values) => Record<string, unknown>
  updateBody: (v: Values, row: T) => Record<string, unknown>
  paths: { create: string; item: (id: string) => string; status?: (id: string) => string; remove?: (id: string) => string }
  /** A row whose status switch / delete is refused (e.g. the main branch). */
  locked?: (r: T) => boolean
  extraActions?: (r: T) => ReactNode
  defaultBranchId?: string
  empty: { none: string; hint: string }
  onFieldChange?: (next: Values, changed: string) => Values
}

/** List + search + create/edit dialog + activate/deactivate (+ delete) for a simple catalog entity. Writes need a connection. */
export function CatalogPage<T extends Row>({ cfg }: { cfg: CatalogConfig<T> }) {
  const { record } = useAuth()
  const online = useOnline()
  const [asOf, setAsOf] = useState('')
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const q = useApiQuery<T[]>(cfg.listPath, asOf ? { asOf } : undefined)
  const branch = useBranchScope()
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [extraTicked, setExtraTicked] = useState<string[]>([])
  const [dialog, setDialog] = useState<{ row?: T } | null>(null)
  const [removing, setRemoving] = useState<T | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const rows = useMemo(() => {
    const s = search.trim().toLowerCase()
    return (q.data ?? [])
      .filter((r) => (!branch || !cfg.matchesBranch || cfg.matchesBranch(r, branch)) && (!s || (cfg.searchFields ?? cfg.searchText)(r).toLowerCase().includes(s)) && (r.isActive === undefined || matchesStatus(statusFilter, r.isActive)) && (!cfg.extraFilter || extraTicked.length === 0 || cfg.extraFilter.matches(r, extraTicked)))
      .sort((a, b) => cfg.searchText(a).localeCompare(cfg.searchText(b)))
  }, [q.data, search, branch, cfg, statusFilter, extraTicked])

  const canCreate = can(record, cfg.createKey)
  const canUpdate = can(record, cfg.updateKey)
  const canRemove = !!cfg.removeKey && can(record, cfg.removeKey)
  const write = async (label: string, method: 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown) => {
    await performWrite({ label, type: `${cfg.noun}.${method.toLowerCase()}`, entity: cfg.noun, request: { method, path, body } })
    invalidateApi()
  }
  const toggle = async (r: T) => {
    setMessage(null)
    try {
      await write(`${r.isActive ? 'Deactivate' : 'Activate'} ${cfg.noun}`, 'PATCH', cfg.paths.status!(r.id), { isActive: !r.isActive })
    } catch (e) {
      setMessage((e as Error).message)
    }
  }
  const remove = async (r: T) => {
    setMessage(null)
    try {
      await write(`Delete ${cfg.noun}`, 'DELETE', cfg.paths.remove!(r.id))
    } catch (e) {
      setMessage((e as Error).message)
    }
    setRemoving(null)
  }

  return (
    <section className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">{cfg.title}</h1>
          <p className="text-sm text-neutral-500">{cfg.subtitle}</p>
        </div>
        <FilterToggle />
      </div>
      <div className="flex gap-2">
        <div className="flex flex-1 gap-2 [&>*]:flex-1">
          {cfg.report && <ReportButton title={cfg.title} subtitle={asOf ? `As of ${asOf.split('-').reverse().join('/')}` : undefined} totalColumns={cfg.reportTotalColumns} rows={cfg.report(ticked.size > 0 ? rows.filter((r) => ticked.has(r.id)) : rows)} />}
          {canCreate && <button className={btnPrimary} onClick={() => setDialog({})}>{cfg.newLabel ?? `New ${cfg.noun}`}</button>}
        </div>
      </div>
      <input className={inputCls} type="search" aria-label={`Search ${cfg.title.toLowerCase()}`} placeholder={`Search ${cfg.title.toLowerCase()}...`} value={search} onChange={(e) => setSearch(e.target.value)} />
      <FilterPanel activeCount={(asOf ? 1 : 0) + (statusFilter !== 'all' ? 1 : 0) + (extraTicked.length > 0 ? 1 : 0)}>
        {cfg.asOfLabel && <label className="block text-sm">{cfg.asOfLabel}<input className={inputCls} type="date" aria-label={cfg.asOfLabel} value={asOf} onChange={(e) => setAsOf(e.target.value)} /></label>}
        <StatusFilterSelect value={statusFilter} onChange={setStatusFilter} allLabel={`All ${cfg.title.toLowerCase()}`} />
        {cfg.extraFilter && <MultiSelect label={cfg.extraFilter.label} allLabel={cfg.extraFilter.allLabel} options={cfg.extraFilter.options} value={extraTicked} onChange={setExtraTicked} selectAll={false} />}
        <button className={btn} disabled={!asOf && statusFilter === 'all' && extraTicked.length === 0} onClick={() => { setAsOf(''); setStatusFilter('all'); setExtraTicked([]) }}>Clear filters</button>
      </FilterPanel>
      {cfg.summary && (
        <dl className="grid grid-cols-2 gap-2 text-center text-sm" data-testid={`${cfg.noun}-summary`}>
          {cfg.summary(rows).map(([k, v]) => <div key={k} className={cardCls}><dt className="text-xs text-neutral-500">{k}</dt><dd className="font-medium tabular-nums">{v}</dd></div>)}
        </dl>
      )}
      <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />
      {!online && (canCreate || canUpdate) && <p className="text-xs text-neutral-500">You are offline. This is saved on this device and sent when you are back online.</p>}
      {message && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{message}</p>}

      {q.error && !q.data ? (
        <ErrorState title={`Failed to load ${cfg.title.toLowerCase()}`} detail={q.error.message} onRetry={() => void q.refresh()} />
      ) : q.loading && !q.data ? (
        <LoadingState />
      ) : (q.data ?? []).length === 0 ? (
        <EmptyState title={cfg.empty.none} hint={cfg.empty.hint} />
      ) : rows.length === 0 ? (
        <EmptyState title={`No matching ${cfg.title.toLowerCase()}`} hint="Try a different search or branch" />
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.id} className={`${cardCls} ${r.isActive === false ? 'opacity-60' : ''}`} data-testid={`${cfg.noun}-${r.id}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-start gap-2">
                  {cfg.selectable && <input type="checkbox" className="mt-0.5 size-5 shrink-0" aria-label={`Include ${cfg.searchText(r)} in the report`} checked={ticked.has(r.id)} onChange={() => setTicked((p) => { const n = new Set(p); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n })} />}
                  <div className="min-w-0">{cfg.card(r)}</div>
                </div>
                {r.isActive !== undefined && (
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${r.isActive ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' : 'bg-neutral-200 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300'}`}>{r.isActive ? 'Active' : 'Inactive'}</span>
                )}
              </div>
              {(canUpdate || canRemove || cfg.extraActions) && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {canUpdate && <button className={btn} onClick={() => setDialog({ row: r })}>Edit</button>}
                  {canUpdate && cfg.paths.status && (
                    <button className={btn} disabled={cfg.locked?.(r)} onClick={() => void toggle(r)}>{r.isActive ? 'Deactivate' : 'Activate'}</button>
                  )}
                  {canRemove && <button className={`${btn} text-red-700 dark:text-red-400`} disabled={cfg.locked?.(r)} onClick={() => setRemoving(r)}>Delete</button>}
                  {cfg.extraActions?.(r)}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {dialog && (
        <FormDialog
          title={dialog.row ? `Edit ${cfg.noun}` : `Create ${cfg.noun}`}
          fields={cfg.fields(dialog.row ? 'edit' : 'create', dialog.row)}
          initial={cfg.initial(dialog.row, cfg.defaultBranchId ?? '')}
          draft={!dialog.row && cfg.draft ? cfg.noun : undefined}
          onChange={cfg.onFieldChange}
          onClose={() => setDialog(null)}
          onSubmit={async (v) => {
            if (dialog.row) {
              const body = cfg.updateBody(v, dialog.row)
              if (Object.keys(body).length) await write(`Edit ${cfg.noun}`, 'PATCH', cfg.paths.item(dialog.row.id), body)
            } else {
              await write(`Add ${cfg.noun}`, 'POST', cfg.paths.create, cfg.createBody(v))
            }
            setDialog(null)
          }}
        />
      )}

      {removing && (
        <Modal title={`Delete ${cfg.noun}?`} onClose={() => setRemoving(null)} footer={<><button className={btn} onClick={() => setRemoving(null)}>Cancel</button><button className={btnDanger} onClick={() => void remove(removing)}>Delete</button></>}>
          <p className="text-sm">{cfg.card.name ? `This ${cfg.noun} will be deleted.` : ''} The server refuses if it is still in use.</p>
        </Modal>
      )}
    </section>
  )
}

/** Only the entries whose value differs (blank strings count as "unset"). */
export function diff(v: Values, row: Record<string, unknown>, keys: string[], numeric: string[] = []): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of keys) {
    const before = row[k] === undefined || row[k] === null ? '' : String(row[k])
    const now = (v[k] ?? '').trim()
    if (before !== now) out[k] = numeric.includes(k) ? Number(now) : now
  }
  return out
}
