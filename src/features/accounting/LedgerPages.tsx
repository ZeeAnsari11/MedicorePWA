import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { DataNotice } from '@/components/ui/DataNotice'
import { btn, btnPrimary, cardCls, inputCls } from '@/components/ui/Modal'
import { SearchSelect } from '@/components/ui/SearchSelect'
import { ErrorState, LoadingState } from '@/components/ui/States'
import { useApiQuery } from '@/offline/query'
import { useBranchScope } from '../shared/branch'
import type { CustomerRow } from '../customers/api'
import type { Vendor } from '../vendors/VendorsPage'
import { CUSTOMER_LEDGER, defaultRange, VENDOR_LEDGER, type LedgerPage, type PartyBalancesResponse, type PartyLedgerConfig, type PartyLedgerResponse } from './ledger-api'
import { FilterToggle } from '@/components/ui/FilterPanel'
import { LedgerExportButtons, LedgerFilters, LedgerTable, money } from './LedgerParts'

const Card = ({ title, value, hint }: { title: string; value: number; hint?: string }) => (
  <div className={cardCls}><p className="text-xs uppercase tracking-wide text-neutral-500">{title}</p><p className="text-lg font-semibold tabular-nums">{money(value)}</p>{hint && <p className="text-xs text-neutral-500">{hint}</p>}</div>
)

/** Query-string state, like the web's URL state: the screen can be linked to and survives a refresh. */
function useUrl() {
  const [params, setParams] = useSearchParams()
  const get = (k: string) => params.get(k) ?? ''
  const set = (patch: Record<string, string | null>, replace = false) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) { if (v) next.set(k, v); else next.delete(k) }
    setParams(next, { replace })
  }
  return { get, set }
}

export function CustomerLedgerPage() { return <PartyLedger config={CUSTOMER_LEDGER} /> }
export function VendorLedgerPage() { return <PartyLedger config={VENDOR_LEDGER} /> }

function PartyLedger({ config }: { config: PartyLedgerConfig }) {
  const url = useUrl()
  const scope = useBranchScope()
  const bq = scope ? { branchId: scope } : {}
  const customers = useApiQuery<CustomerRow[]>(config.kind === 'customers' ? '/customers' : null)
  const vendors = useApiQuery<Vendor[]>(config.kind === 'vendors' ? '/vendors' : null)
  const options = config.kind === 'customers'
    ? (customers.data ?? []).map((c) => ({ value: c.id, label: c.territory ? `${c.name} (${c.territory})` : c.name }))
    : (vendors.data ?? []).map((v) => ({ value: v.id, label: v.company }))
  const partyId = url.get('party')
  const view = url.get('view') || (partyId ? 'ledger' : 'list')
  const def = defaultRange()
  const from = url.get('from') || def.from
  const to = url.get('to') || def.to
  const page = Number(url.get('page')) || 1
  const limit = Number(url.get('limit')) || 50

  const ledgerQ = useApiQuery<PartyLedgerResponse>(view === 'ledger' && partyId ? `/accounting/${config.kind}/${partyId}/ledger` : null, { ...bq, from, to, page, limit })

  const [searchInput, setSearchInput] = useState(url.get('q'))
  const q = url.get('q')
  useEffect(() => { const t = setTimeout(() => { if (searchInput.trim() !== q) url.set({ q: searchInput.trim() || null, lpage: null }, true) }, 300); return () => clearTimeout(t) }, [searchInput]) // eslint-disable-line react-hooks/exhaustive-deps
  const sortBy = url.get('sort') === 'name' ? 'name' : 'balance'
  const sortDir = url.get('dir') === 'asc' ? 'asc' : url.get('dir') === 'desc' ? 'desc' : sortBy === 'name' ? 'asc' : 'desc'
  const listPage = Number(url.get('lpage')) || 1
  const hasBalance = url.get('bal') === '1'
  const balQ = useApiQuery<PartyBalancesResponse>(view === 'list' ? `/accounting/${config.kind}/balances` : null, {
    ...bq, search: q || undefined, hasBalance: hasBalance || undefined, from: url.get('from') || undefined, to: url.get('to') || undefined, sortBy, sortDir, page: listPage, limit: 25,
  })
  const toggleSort = (c: 'name' | 'balance') => sortBy === c ? url.set({ sort: c, dir: sortDir === 'asc' ? 'desc' : 'asc', lpage: null }) : url.set({ sort: c, dir: c === 'name' ? 'asc' : 'desc', lpage: null })

  const ledger = ledgerQ.data
  const s = ledger?.summary
  const closing = ledger?.closingBalance ?? 0
  const bal = balQ.data
  const exportPermission = config.kind === 'vendors' ? 'acc_vendor_ledger:export' : 'acc_customer_ledger:export'

  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">{config.singular} Ledger</h1>
        <p className="text-sm text-neutral-500">{config.description}</p>
      </div>
      <div className="flex gap-1.5" role="group" aria-label="View">
        <button className={view === 'list' ? btnPrimary : btn} onClick={() => url.set({ view: 'list' })}>All {config.plural}</button>
        <button className={view === 'ledger' ? btnPrimary : btn} onClick={() => url.set({ view: 'ledger' })}>Ledger</button>
      </div>

      {view === 'ledger' ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1"><SearchSelect label={config.singular} value={partyId} options={options} onChange={(v) => url.set({ party: v || null, page: null })} placeholder={`Select a ${config.singular.toLowerCase()}`} /></div>
            {partyId && <LedgerExportButtons permission={exportPermission} path={`/accounting/${config.kind}/${partyId}/ledger/export`} query={{ branchId: scope ?? undefined, from, to }} baseName={`${config.kind}-ledger-${from}-to-${to}`} statement disabled={!ledger} />}
            <FilterToggle />
          </div>
          <LedgerFilters from={from} to={to} onChange={(p) => url.set({ from: p.from, to: p.to, page: null })} />
          <DataNotice fromCache={ledgerQ.fromCache} cachedAt={ledgerQ.cachedAt} />
          {!partyId ? <p className="py-12 text-center text-sm text-neutral-500">Select a {config.singular.toLowerCase()} to view their ledger.</p>
            : ledgerQ.error && !ledger ? <ErrorState title="Failed to load the ledger" detail={ledgerQ.error.message} onRetry={() => void ledgerQ.refresh()} />
            : !ledger || !s ? <LoadingState />
            : (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
                  <Card title="Opening balance" value={s.openingBalance} />
                  <Card title={config.billedLabel} value={s.billed} />
                  <Card title={config.settledLabel} value={s.settled} />
                  <Card title="Total returns" value={s.returns} />
                  <Card title="Closing balance" value={s.closingBalance} hint={closing >= 0 ? config.positiveHint : config.negativeHint} />
                </div>
                <LedgerTable variant="party" partyKind={config.kind} ledger={ledger} closingLabel={`Closing balance — ${(closing >= 0 ? config.positiveHint : config.negativeHint).toLowerCase()}`} onPageChange={(p) => url.set({ page: String(p) })} onLimitChange={(l) => url.set({ limit: String(l), page: null })} />
              </div>
            )}
        </>
      ) : (
        <>
          <input className={inputCls} type="search" aria-label={`Search ${config.plural}`} placeholder={`Search ${config.plural}...`} value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
          <div className="grid grid-cols-2 gap-2">
            <input className={inputCls} type="date" aria-label="From date" value={url.get('from')} onChange={(e) => url.set({ from: e.target.value || null, lpage: null })} />
            <input className={inputCls} type="date" aria-label="To date" value={url.get('to')} onChange={(e) => url.set({ to: e.target.value || null, lpage: null })} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={hasBalance} onChange={(e) => url.set({ bal: e.target.checked ? '1' : null, lpage: null })} /> Has balance only</label>
            <div className="flex items-center gap-2">
              <button className={btn} disabled={!searchInput && !hasBalance} onClick={() => { setSearchInput(''); url.set({ q: null, bal: null, lpage: null }, true) }}>Clear filters</button>
              <LedgerExportButtons permission={exportPermission} path={`/accounting/${config.kind}/balances/export`} query={{ branchId: scope ?? undefined, search: q || undefined, hasBalance: hasBalance ? 'true' : undefined, from: url.get('from') || undefined, to: url.get('to') || undefined, sortBy, sortDir }} baseName={`all-${config.kind}-ledger`} disabled={!bal} />
            </div>
          </div>
          <div className="flex gap-2 text-sm">
            <button className={btn} onClick={() => toggleSort('name')}>{config.singular} {sortBy === 'name' ? (sortDir === 'asc' ? '↑' : '↓') : '↕'}</button>
            <button className={btn} onClick={() => toggleSort('balance')}>Balance {sortBy === 'balance' ? (sortDir === 'asc' ? '↑' : '↓') : '↕'}</button>
          </div>
          <DataNotice fromCache={balQ.fromCache} cachedAt={balQ.cachedAt} />
          {balQ.error && !bal ? <ErrorState title="Failed to load" detail={balQ.error.message} onRetry={() => void balQ.refresh()} /> : !bal ? <LoadingState /> : (
            <div className="space-y-3">
              {bal.summary && (
                <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
                  <Card title="Opening balance" value={bal.summary.openingBalance} />
                  <Card title={config.billedLabel} value={bal.summary.billed} />
                  <Card title={config.settledLabel} value={bal.summary.settled} />
                  <Card title="Total returns" value={bal.summary.returns} />
                  <Card title="Closing balance" value={bal.summary.closingBalance} hint={bal.summary.closingBalance >= 0 ? config.positiveHint : config.negativeHint} />
                </div>
              )}
              <ul className="space-y-2">
                {bal.items.length === 0 && <li className={`${cardCls} py-6 text-center text-neutral-500`}>No {config.plural} found.</li>}
                {bal.items.map((r) => (
                  <li key={r.partyId} className={cardCls}>
                    <button className="block w-full text-left" onClick={() => url.set({ view: 'ledger', party: r.partyId, page: null })}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[15px] font-semibold">{r.name}{r.territory && <span className="font-normal text-neutral-500"> ({r.territory})</span>}</p>
                          <p className="text-xs text-neutral-500 tabular-nums">{config.billedLabel} {money(r.billed ?? 0)} · {config.settledLabel} {money(r.settled ?? 0)} · Returns {money(r.returns ?? 0)}</p>
                          <p className="text-xs text-neutral-500 tabular-nums">{config.accountLabel} {money(r.accountBalance)} · Advance {money(r.advanceBalance)}</p>
                        </div>
                        <b className="tabular-nums">{money(r.balance)}</b>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
              <div className="flex items-center justify-between text-sm text-neutral-500">
                <span>{bal.total} {bal.total === 1 ? config.singular.toLowerCase() : config.plural}</span>
                <div className="flex items-center gap-2">
                  <button className={btn} disabled={bal.page <= 1} onClick={() => url.set({ lpage: String(bal.page - 1) })}>Previous</button>
                  <span>Page {bal.page} of {Math.max(1, Math.ceil(bal.total / bal.limit))}</span>
                  <button className={btn} disabled={bal.page >= Math.ceil(bal.total / bal.limit)} onClick={() => url.set({ lpage: String(bal.page + 1) })}>Next</button>
                </div>
              </div>
            </div>
          )}
        </>
      )}
      <p className="text-xs text-neutral-500"><Link className="underline" to="/accounting">Back to Accounting</Link></p>
    </section>
  )
}

export function GeneralLedgerPage() {
  const url = useUrl()
  const scope = useBranchScope()
  const accountId = url.get('account')
  const def = defaultRange()
  const from = url.get('from') || def.from
  const to = url.get('to') || def.to
  const page = Number(url.get('page')) || 1
  const limit = Number(url.get('limit')) || 50
  const sortDir = url.get('sort') === 'desc' ? 'desc' : 'asc'
  const q = useApiQuery<LedgerPage>('/accounting/general-ledger', { accountId: accountId || undefined, ...(scope ? { branchId: scope } : {}), from, to, page, limit, sortDir })
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2"><div><h1 className="text-xl font-semibold">Journal Ledger</h1><p className="text-sm text-neutral-500">Every posted line across all accounts.</p></div><FilterToggle /></div>
      <div className="flex justify-end"><LedgerExportButtons permission="acc_general_ledger:export" path="/accounting/general-ledger/export" query={{ accountId: accountId || undefined, branchId: scope ?? undefined, from, to, sortDir }} baseName={`general-ledger-${from}-to-${to}`} disabled={!q.data} /></div>
      <LedgerFilters from={from} to={to} onChange={(p) => url.set({ from: p.from, to: p.to, page: null })} />
      <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />
      {q.error && !q.data ? <ErrorState title="Failed to load the ledger" detail={q.error.message} onRetry={() => void q.refresh()} /> : !q.data ? <LoadingState /> : (
        <LedgerTable variant="gl" ledger={q.data} closingLabel="Closing balance" sortDir={sortDir} onSortChange={(d) => url.set({ sort: d === 'desc' ? 'desc' : null, page: null })} onPageChange={(p) => url.set({ page: String(p) })} onLimitChange={(l) => url.set({ limit: String(l), page: null })} />
      )}
    </section>
  )
}
