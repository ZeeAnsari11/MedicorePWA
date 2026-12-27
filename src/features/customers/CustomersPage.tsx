import { roundMoney, wholeAmount } from '@/lib/money'
import { useDialogDraft } from '@/lib/form-draft'
import { DraftNotice } from '@/components/ui/DraftNotice'
import { useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router'
import { ApiError } from '@/api/client'
import { authStore, useAuth } from '@/auth/auth-store'
import { can, isAdmin } from '@/auth/permissions'
import { DataNotice } from '@/components/ui/DataNotice'
import { btn, btnDanger, btnPrimary, cardCls, inputCls, Modal } from '@/components/ui/Modal'
import { FilterPanel, FilterToggle } from '@/components/ui/FilterPanel'
import { MultiSelect } from '@/components/ui/MultiSelect'
import { ReportButton } from '@/components/ui/ReportButton'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States'
import type { OutboxOp } from '@/db'
import { useOnline } from '@/hooks/useOnline'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import type { QueuedPayload } from '@/offline/replay-transport'
import { performWrite, OfflineWriteError } from '@/offline/write'
import { currentScope, useSyncEngine } from '@/sync/runtime'
import { usePendingOps } from '../sales/data'
import { uuidv7 } from '@/sync/ids'
import {
  changedFields, validateCustomer,
  type BranchRow, type CityRow, type CustomerCreateBody, type CustomerForm, type CustomerRow, type TerritoryRow,
} from './api'
import { Select } from '@/components/ui/Select'

type Pending = { kind: 'create' | 'update' | 'delete'; opId: string; status: OutboxOp['status']; error?: string }
type Item = { row: CustomerRow; pending?: Pending }

const money = (n?: number) => (typeof n === 'number' ? wholeAmount(n) : '—')
const bodyOf = (op: OutboxOp) => ((op.payload as QueuedPayload).request.body ?? {}) as Record<string, unknown>

/** Customers screen: same fields, rules and permissions as the web app; works from saved data offline. */
export default function CustomersPage() {
  const { record } = useAuth()
  const online = useOnline()
  const engine = useSyncEngine()
  const db = authStore.db()
  // Balances as they stood at the end of this day (empty: today), like the web.
  const [asOf, setAsOf] = useState('')
  const customers = useApiQuery<CustomerRow[]>('/customers', asOf ? { asOf } : undefined)
  const [search, setSearch] = useState('')
  // Ticked customers: the report carries only these (none ticked means every customer shown).
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const toggleTick = (id: string) => setTicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const [cityFilter, setCityFilter] = useState<string[]>([])
  const [territoryFilter, setTerritoryFilter] = useState<string[]>([])
  const locCities = useApiQuery<CityRow[]>('/locations/cities')
  const locTerritories = useApiQuery<TerritoryRow[]>('/locations/territories')
  const [form, setForm] = useState<{ editing: Item | null } | null>(null)
  const [deleting, setDeleting] = useState<Item | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  // Everything the user did that the server has not confirmed yet.
  const ops = useLiveQuery(
    async () => (db ? (await db.outbox.list()).filter((o) => o.entity === 'customers' && o.status !== 'applied') : []),
    [db],
  )

  const items = useMemo<Item[]>(() => {
    const pendingBy = (o: OutboxOp): Pending => ({
      kind: o.type.endsWith('.create') ? 'create' : o.type.endsWith('.delete') ? 'delete' : 'update',
      opId: o.opId,
      status: o.status,
      error: o.lastError?.message,
    })
    const out = new Map<string, Item>()
    for (const c of customers.data ?? []) out.set(c.id, { row: c })
    for (const o of ops ?? []) {
      const b = bodyOf(o)
      if (o.type === 'customers.create') out.set(o.clientId, { row: { id: o.clientId, ...(b as Partial<CustomerRow>), name: String(b.name ?? '') }, pending: pendingBy(o) })
      else if (out.has(o.clientId)) {
        const cur = out.get(o.clientId)!
        out.set(o.clientId, o.type === 'customers.delete' ? { row: cur.row, pending: pendingBy(o) } : { row: { ...cur.row, ...(b as Partial<CustomerRow>) }, pending: pendingBy(o) })
      }
    }
    const q = search.trim().toLowerCase()
    return [...out.values()]
      .filter((i) => (cityFilter.length === 0 || cityFilter.includes(i.row.city?.trim() ?? '')) && (territoryFilter.length === 0 || territoryFilter.includes(i.row.territory?.trim() ?? '')))
      .filter((i) => !q || [i.row.name, i.row.code, i.row.phone, i.row.address, i.row.city, i.row.territory, i.row.customerNumber].some((v) => v && String(v).toLowerCase().includes(q)))
      .sort((a, b) => a.row.name.localeCompare(b.row.name))
  }, [customers.data, ops, search, cityFilter, territoryFilter])

  // Same options as the web: the configured places plus any a customer already uses.
  const placeOptions = (listed: string[], used: (c: CustomerRow) => string | undefined) =>
    [...new Set([...listed, ...(customers.data ?? []).map((c) => used(c)?.trim() ?? '').filter(Boolean)])].sort((a, b) => a.localeCompare(b)).map((v) => ({ value: v, label: v }))
  const cityOptions = useMemo(() => placeOptions((locCities.data ?? []).filter((c) => c.isActive !== false).map((c) => c.name), (c) => c.city), [customers.data, locCities.data]) // eslint-disable-line react-hooks/exhaustive-deps
  const territoryOptions = useMemo(() => placeOptions((locTerritories.data ?? []).filter((t) => t.isActive !== false).map((t) => t.name), (c) => c.territory), [customers.data, locTerritories.data]) // eslint-disable-line react-hooks/exhaustive-deps

  const reportItems = ticked.size > 0 ? items.filter((i) => ticked.has(i.row.id)) : items
  const boxes: [string, string][] = [
    ['Customers', String(items.length)],
    ['Total sold', wholeAmount(items.reduce((n, i) => n + (i.row.totalSold ?? 0), 0))],
    ['Received', wholeAmount(items.reduce((n, i) => n + (i.row.totalReceived ?? 0), 0))],
    ['Receivable', wholeAmount(items.reduce((n, i) => n + Math.max(i.row.outstandingBalance ?? 0, 0), 0))],
  ]

  if (!db || !record) return <ErrorState title="No account is open" />
  const canCreate = can(record, 'customers:create')
  const canUpdate = can(record, 'customers:update')
  const canDelete = can(record, 'customers:delete')

  const afterWrite = () => {
    invalidateApi()
    void engine?.syncNow()
  }

  const remove = async (it: Item) => {
    setMessage(null)
    try {
      if (it.pending?.kind === 'create') {
        await engine!.discardOp(it.pending.opId, { confirmed: true }) // never sent: nothing to delete on the server
      } else {
        await performWrite({
          label: `Delete customer ${it.row.name}`, type: 'customers.delete', entity: 'customers', clientId: it.row.id, replaySafe: true,
          request: { method: 'DELETE', path: `/customers/${it.row.id}`, branch: branchHeader(), missingIsDone: true },
        })
      }
      afterWrite()
    } catch (e) {
      setMessage(e instanceof ApiError || e instanceof OfflineWriteError ? e.message : (e as Error).message)
    }
    setDeleting(null)
  }

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div><h1 className="text-[22px] font-bold tracking-tight">Customers</h1><p className="text-sm text-neutral-500">Customer records and outstanding balances</p></div>
        <FilterToggle />
      </div>
      <div className="flex gap-2">
        <div className="flex flex-1 gap-2 [&>*]:flex-1">
          <ReportButton title="Customers" subtitle={asOf ? `As of ${asOf.split('-').reverse().join('/')}` : undefined} totalColumns={['Outstanding']}
            rows={reportItems.map(({ row: c }) => ({ Name: c.name, Code: c.code ?? '', Phone: c.phone ?? '', Territory: c.territory ?? '', City: c.city ?? '', Address: c.address ?? '', Outstanding: roundMoney(c.outstandingBalance ?? 0).toLocaleString('en-US') }))} />
          {canCreate && <button className={btnPrimary} onClick={() => setForm({ editing: null })}>New Customer</button>}
        </div>
      </div>
      <input className={inputCls} type="search" aria-label="Search customers" placeholder="Search customers..." value={search} onChange={(e) => setSearch(e.target.value)} />
      <FilterPanel activeCount={(cityFilter.length > 0 ? 1 : 0) + (territoryFilter.length > 0 ? 1 : 0) + (asOf ? 1 : 0)}>
        <MultiSelect label="City" allLabel="All cities" selectAll={false} options={cityOptions} value={cityFilter} onChange={setCityFilter} />
        <MultiSelect label="Territory" allLabel="All territories" selectAll={false} options={territoryOptions} value={territoryFilter} onChange={setTerritoryFilter} />
        <label className="block text-sm">Balance as of<input className={inputCls} type="date" aria-label="Balance as of date" value={asOf} onChange={(e) => setAsOf(e.target.value)} /></label>
        <button className={btn} disabled={cityFilter.length === 0 && territoryFilter.length === 0 && !asOf} onClick={() => { setCityFilter([]); setTerritoryFilter([]); setAsOf('') }}>Clear filters</button>
      </FilterPanel>
      <dl className="grid grid-cols-2 gap-2.5" data-testid="customers-summary">
        {boxes.map(([k, v]) => <div key={k} className={`${cardCls} !px-3.5 !py-3`}><dt>{k}</dt><dd className="mt-1 text-lg tabular-nums">{v}</dd></div>)}
      </dl>
      <DataNotice fromCache={customers.fromCache} cachedAt={customers.cachedAt} />
      {message && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{message}</p>}

      {customers.error && !customers.data ? (
        <ErrorState title="Failed to load customers" detail={customers.error.message} onRetry={() => void customers.refresh()} />
      ) : customers.loading && !customers.data && items.length === 0 ? (
        <LoadingState label="Loading customers…" />
      ) : items.length === 0 ? (
        <EmptyState title={search ? 'No matching customers' : online || customers.data ? 'No customers yet' : 'No saved customers on this device'} hint={!online && !customers.data ? 'Connect once to download them for offline use.' : search ? undefined : 'Add a customer to start recording sales'} />
      ) : (
        <ul className="space-y-2">
          {items.map((it) => (
            <li key={it.row.id} className={`${cardCls} ${it.pending?.kind === 'delete' ? 'opacity-60' : ''}`} data-testid={`customer-${it.row.id}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-[15px] font-semibold"><input type="checkbox" className="size-5 shrink-0" aria-label={`Include ${it.row.name} in the report`} checked={ticked.has(it.row.id)} onChange={() => toggleTick(it.row.id)} />{it.row.name}</p>
                  <p className="text-neutral-500">{[it.row.code, it.row.city, it.row.territory].filter(Boolean).join(' · ')}</p>
                  {it.row.phone && <p className="text-neutral-500">{it.row.phone}</p>}
                  {it.row.address && <p className="text-neutral-500">{it.row.address}</p>}
                  {it.row.branchId && <p className="text-neutral-500">{record.branches.find((b) => b.id === it.row.branchId)?.name ?? ''}</p>}
                  <p className="text-neutral-500">Balance {money(it.row.outstandingBalance)}</p>
                </div>
                {it.pending && <PendingBadge p={it.pending} />}
              </div>
              {it.pending?.error && <p className="mt-1 text-red-600 dark:text-red-400">{it.pending.error} <Link className="underline" to="/more/sync">Sync center</Link></p>}
              {it.pending?.kind !== 'delete' && (canUpdate || canDelete) && (
                <div className="mt-2 flex gap-2">
                  {canUpdate && <button className={btn} onClick={() => setForm({ editing: it })}>Edit</button>}
                  {canDelete && <button className={`${btn} text-red-700 dark:text-red-400`} onClick={() => setDeleting(it)}>Delete</button>}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {form && (
        <CustomerFormDialog
          editing={form.editing}
          onClose={() => setForm(null)}
          onSaved={() => {
            setForm(null)
            afterWrite()
          }}
        />
      )}

      {deleting && (
        <Modal
          title={`Delete ${deleting.row.name}?`}
          onClose={() => setDeleting(null)}
          footer={<><button className={btn} onClick={() => setDeleting(null)}>Cancel</button><button className={btnDanger} onClick={() => void remove(deleting)}>Delete</button></>}
        >
          <p className="text-sm">
            {deleting.pending?.kind === 'create'
              ? 'This customer has not been sent to the server yet. Deleting it discards it permanently.'
              : 'The customer is removed on the server (it refuses if a balance is outstanding). Offline, the deletion is sent when you are back online.'}
          </p>
        </Modal>
      )}
    </section>
  )
}

function PendingBadge({ p }: { p: Pending }) {
  const bad = p.status === 'rejected' || p.status === 'blocked'
  const text = bad ? 'Needs attention' : p.kind === 'create' ? 'Pending · not on server' : p.kind === 'delete' ? 'Deletion pending' : 'Changes pending'
  return <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${bad ? 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200' : 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100'}`}>{text}</span>
}

/** Admins' branch selection when the request was made (non-POST requests send it as X-Branch-Id). */
const branchHeader = (): string | null => {
  const s = currentScope()
  return s === 'all' ? null : s
}

/**
 * Add or edit a customer. Also opened from the sale form ("+ New customer"): `branchId` preselects the sale's branch, and
 * `onSaved` gets the new customer's id: the server's when saved online, or the local id when saved offline (the sale then
 * waits for the customer and sync swaps in the server id).
 */
export function CustomerFormDialog({ editing, onClose, onSaved, branchId }: { editing: Item | null; onClose: () => void; onSaved: (createdId?: string) => void; branchId?: string }) {
  const { record } = useAuth()
  const engine = useSyncEngine()
  const online = useOnline()
  const creating = !editing
  const admin = isAdmin(record)
  const branches = useApiQuery<BranchRow[]>('/branches')
  const cities = useApiQuery<CityRow[]>('/locations/cities')
  const territories = useApiQuery<TerritoryRow[]>('/locations/territories')
  // Users who may create customers but not read the location lists (e.g. order bookers) get none from the server:
  // the places already used by the customers saved on this device (online or offline) are offered instead.
  const savedCustomers = useApiQuery<CustomerRow[]>('/customers')
  const opId = useRef(uuidv7()) // one id per form: pressing Save twice, or a retry, can never create two customers
  const e0 = editing?.row
  const [v, setV] = useState<CustomerForm>({
    name: e0?.name ?? '', phone: e0?.phone ?? '', address: e0?.address ?? '', code: e0?.code ?? '',
    ntn: e0?.ntn ?? '', licenseNumber: e0?.licenseNumber ?? '', licenseExpiry: e0?.licenseExpiry ? e0.licenseExpiry.slice(0, 10) : '', showOutstandingOnInvoice: e0?.showOutstandingOnInvoice, showRemarksOnInvoice: e0?.showRemarksOnInvoice,
    territory: e0?.territory ?? '', city: e0?.city ?? '', isDealer: !!e0?.isDealer,
    branchId: e0?.branchId ?? branchId ?? (admin ? '' : (record?.branchId ?? '')),
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [failure, setFailure] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [newPlace, setNewPlace] = useState<'city' | 'territory' | null>(null)
  const [newName, setNewName] = useState('')
  const blank = (): CustomerForm => ({ name: '', phone: '', address: '', code: '', ntn: '', licenseNumber: '', licenseExpiry: '', territory: '', city: '', isDealer: false, branchId: admin ? '' : (record?.branchId ?? '') })
  const draft = useDialogDraft<CustomerForm>('customer', creating, v, setV,
    (d) => !d.name.trim() && !d.phone?.trim() && !d.address.trim() && !d.code?.trim() && !d.ntn?.trim() && !d.licenseNumber?.trim() && !d.licenseExpiry && !d.city && !d.territory && !d.isDealer && (admin ? !d.branchId : true))
  const set = <K extends keyof CustomerForm>(k: K, val: CustomerForm[K]) => setV((p) => ({ ...p, [k]: val }))

  const activeBranches = (branches.data ?? []).filter((b) => b.isActive)
  // A new customer starts with the branch's "Show previous balance on customer invoice" switch (on unless it was turned off).
  const branchShows = (id?: string) => (branches.data ?? []).find((b) => b.id === id)?.showPreviousBalance ?? true
  const showOnInvoice = v.showOutstandingOnInvoice ?? branchShows(v.branchId || e0?.branchId)
  // ...and the branch's "Show Remarks on Sales Invoice" switch (on unless it was turned off).
  const showRemarks = v.showRemarksOnInvoice ?? (branches.data ?? []).find((b) => b.id === (v.branchId || e0?.branchId))?.showInvoiceRemarks ?? true
  const derived = useMemo(() => {
    const cs = new Map<string, CityRow>()
    const ts = new Map<string, TerritoryRow>()
    for (const c of savedCustomers.data ?? []) {
      const city = c.city?.trim()
      if (!city) continue
      cs.set(city.toLowerCase(), { id: city, name: city, isActive: true })
      const t = c.territory?.trim()
      if (t) ts.set(`${city.toLowerCase()}|${t.toLowerCase()}`, { id: `${city}|${t}`, name: t, cityId: city, isActive: true })
    }
    return { cities: [...cs.values()].sort((a, b) => a.name.localeCompare(b.name)), territories: [...ts.values()].sort((a, b) => a.name.localeCompare(b.name)) }
  }, [savedCustomers.data])
  const haveLocationLists = (cities.data?.length ?? 0) > 0
  const branchCities = (haveLocationLists ? cities.data ?? [] : derived.cities).filter((c) => c.isActive && (!c.branchId || c.branchId === v.branchId))
  const cityRow = branchCities.find((c) => c.name === v.city)
  const cityTerritories = (haveLocationLists ? territories.data ?? [] : derived.territories).filter((t) => t.isActive && cityRow && t.cityId === cityRow.id)
  // Anyone who can create a customer can name a new city/territory on it; the server adds it to the lists when the customer is saved.
  const canCreatePlaceRecord = can(record, 'locations:create')
  const canAddPlace = canCreatePlaceRecord || can(record, 'customers:create') || can(record, 'sales:create')
  // Places typed for customers still waiting to sync (same branch): offered too, so a second offline customer can use them.
  const pendingCustomerOps = usePendingOps('customers')
  const pendingPlaces = useMemo(() => {
    const cities = new Set<string>()
    const territories = new Set<string>()
    for (const o of pendingCustomerOps) {
      const b = (o.payload as QueuedPayload).request.body as { branchId?: string; city?: string; territory?: string } | undefined
      if (!b || (b.branchId && b.branchId !== v.branchId)) continue
      if (b.city?.trim() && !branchCities.some((c) => c.name === b.city)) cities.add(b.city.trim())
      if (b.city === v.city && b.territory?.trim() && !cityTerritories.some((t) => t.name === b.territory)) territories.add(b.territory.trim())
    }
    return { cities: [...cities].sort(), territories: [...territories].sort() }
  }, [pendingCustomerOps, branchCities, cityTerritories, v.branchId, v.city])

  const addPlace = async () => {
    const name = newName.trim()
    if (!name || !newPlace) return
    setFailure(null)
    // Offline (or a territory under a city that is not on the server yet), the name is only put on the form: saving the
    // customer adds the city/territory to the branch's lists on the server (the API's locations.ensure), when it syncs.
    if (!online || !canCreatePlaceRecord || !haveLocationLists || (newPlace === 'territory' && !cityRow)) {
      set(newPlace, name)
      if (newPlace === 'city') set('territory', '')
      setNewPlace(null)
      setNewName('')
      return
    }
    try {
      await performWrite({
        label: `Add ${newPlace} ${name}`, type: `locations.${newPlace}`, entity: 'locations',
        request: newPlace === 'city'
          ? { method: 'POST', path: '/locations/cities', body: { name, branchId: v.branchId } }
          : { method: 'POST', path: '/locations/territories', body: { cityId: cityRow!.id, name, branchId: v.branchId } },
      })
      invalidateApi()
      set(newPlace, name)
      if (newPlace === 'city') set('territory', '')
      setNewPlace(null)
      setNewName('')
    } catch (err) {
      setFailure((err as Error).message)
    }
  }

  const save = async () => {
    const errs = validateCustomer(v, creating)
    setErrors(errs)
    if (Object.keys(errs).length) return
    setBusy(true)
    setFailure(null)
    try {
      if (creating) {
        const body: CustomerCreateBody = { name: v.name.trim(), branchId: v.branchId, phone: v.phone?.trim() || undefined, address: v.address.trim(), code: v.code?.trim() || undefined, ntn: v.ntn?.trim() || undefined, licenseNumber: v.licenseNumber?.trim() || undefined, licenseExpiry: v.licenseExpiry || undefined, showOutstandingOnInvoice: showOnInvoice, ...(v.showRemarksOnInvoice !== undefined && { showRemarksOnInvoice: v.showRemarksOnInvoice }), territory: v.territory.trim(), city: v.city.trim(), isDealer: v.isDealer, clientOpId: opId.current }
        const r = await performWrite<{ id: string }>({ label: `Add customer ${body.name}`, type: 'customers.create', entity: 'customers', clientId: opId.current, replaySafe: true, request: { method: 'POST', path: '/customers', body, idFrom: 'id' } })
        draft.clear()
        onSaved(r.status === 'done' ? r.data.id : opId.current)
        return
      } else if (editing!.pending?.kind === 'create') {
        // Not on the server yet: change the queued request itself (the "edit an unsynced change" rule).
        const op = (await authStore.db()!.outbox.get(editing!.pending.opId))!
        const p = op.payload as QueuedPayload
        const body = { ...(p.request.body as object), name: v.name.trim(), phone: v.phone?.trim() || undefined, address: v.address.trim(), code: v.code?.trim() || undefined, ntn: v.ntn?.trim() || undefined, licenseNumber: v.licenseNumber?.trim() || undefined, licenseExpiry: v.licenseExpiry || undefined, showOutstandingOnInvoice: showOnInvoice, ...(v.showRemarksOnInvoice !== undefined && { showRemarksOnInvoice: v.showRemarksOnInvoice }), territory: v.territory.trim(), city: v.city.trim(), isDealer: v.isDealer }
        await engine!.editOp(op.opId, { payload: { ...p, label: `Add customer ${v.name.trim()}`, request: { ...p.request, body } } })
      } else {
        const patch = changedFields(editing!.row, v)
        if (Object.keys(patch).length) {
          await performWrite({ label: `Edit customer ${v.name.trim()}`, type: 'customers.update', entity: 'customers', clientId: editing!.row.id, replaySafe: true, request: { method: 'PATCH', path: `/customers/${editing!.row.id}`, body: patch, branch: branchHeader() } })
        }
      }
      draft.clear()
      onSaved()
    } catch (err) {
      setFailure(err instanceof ApiError || err instanceof OfflineWriteError ? err.message : (err as Error).message)
      setBusy(false)
    }
  }

  const err = (k: string) => errors[k] && <span role="alert" className="text-xs text-red-600 dark:text-red-400">{errors[k]}</span>
  return (
    <>
      <Modal
        title={creating ? 'Add customer' : 'Edit customer'}
        onClose={onClose}
        footer={<><button className={btn} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy} onClick={() => void save()}>Save</button></>}
      >
        {draft.resumed && <DraftNotice what="customer" onDiscard={() => { draft.clear(); setV(blank()) }} />}
        {creating && (
          <label className="block text-sm">Branch
            <Select className={inputCls} value={v.branchId} disabled={!admin} onChange={(e) => setV((p) => ({ ...p, branchId: e.target.value, city: '', territory: '' }))}>
              <option value="">Select branch</option>
              {(admin ? activeBranches : activeBranches.filter((b) => b.id === record?.branchId)).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
            {err('branchId')}
          </label>
        )}
        <div><label className="block text-sm">Name<input className={inputCls} value={v.name} onChange={(e) => set('name', e.target.value)} /></label>{err('name')}</div>
        <label className="block text-sm">Phone<input className={inputCls} inputMode="tel" value={v.phone ?? ''} onChange={(e) => set('phone', e.target.value)} /></label>
        <div><label className="block text-sm">Address<input className={inputCls} value={v.address} onChange={(e) => set('address', e.target.value)} /></label>{err('address')}</div>
        <label className="block text-sm">Code<input className={inputCls} placeholder="Optional" value={v.code ?? ''} onChange={(e) => set('code', e.target.value)} /></label>
        <label className="block text-sm">NTN<input className={inputCls} placeholder="Optional" value={v.ntn ?? ''} onChange={(e) => set('ntn', e.target.value)} /></label>
        <label className="block text-sm">License #<input className={inputCls} placeholder="Optional" maxLength={60} value={v.licenseNumber ?? ''} onChange={(e) => set('licenseNumber', e.target.value)} /></label>
        <label className="block text-sm">License Exp<input className={inputCls} type="date" value={v.licenseExpiry ?? ''} onChange={(e) => set('licenseExpiry', e.target.value)} /></label>
        <label className="block text-sm">City
          <Select className={inputCls} value={v.city} searchLabel="Search cities..." footer={canAddPlace && v.branchId ? { label: 'Create new city', onClick: () => { setNewName(''); setNewPlace('city') } } : undefined} onChange={(e) => setV((p) => ({ ...p, city: e.target.value, territory: '' }))}>
            <option value="">Select city</option>
            {v.city && !cityRow && !pendingPlaces.cities.includes(v.city) && <option value={v.city}>{v.city}</option>}
            {branchCities.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
            {pendingPlaces.cities.map((c) => <option key={`p-${c}`} value={c}>{c} (not synced yet)</option>)}
          </Select>
          {err('city')}
        </label>
        <label className="block text-sm">Territory
          <Select className={inputCls} value={v.territory} disabled={!v.city} searchLabel="Search territories..." footer={canAddPlace && v.branchId && v.city ? { label: 'Create new territory', onClick: () => { setNewName(''); setNewPlace('territory') } } : undefined} onChange={(e) => set('territory', e.target.value)}>
            <option value="">{v.city ? 'Select territory' : 'Select a city first'}</option>
            {v.territory && !cityTerritories.some((t) => t.name === v.territory) && !pendingPlaces.territories.includes(v.territory) && <option value={v.territory}>{v.territory}</option>}
            {cityTerritories.map((t) => <option key={t.id} value={t.name}>{t.name}</option>)}
            {pendingPlaces.territories.map((t) => <option key={`p-${t}`} value={t}>{t} (not synced yet)</option>)}
          </Select>
          {err('territory')}
        </label>
        {!online && canAddPlace && <p className="text-xs text-neutral-500">Offline: a new city or territory is saved with the customer and added to the lists when it syncs</p>}
        {/* Not asked for when a customer is created (a new customer is retail); an existing customer can still be marked a dealer. */}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showOnInvoice} onChange={(e) => set('showOutstandingOnInvoice', e.target.checked)} /> Show outstanding balance on invoice</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showRemarks} onChange={(e) => set('showRemarksOnInvoice', e.target.checked)} /> Show remarks, notes and stamp on invoice</label>
        {failure && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{failure}</p>}
      </Modal>
      {newPlace && (
        <Modal title={newPlace === 'city' ? 'Create City' : 'Create Territory'} onClose={() => setNewPlace(null)}
          footer={<><button className={btn} onClick={() => setNewPlace(null)}>Cancel</button><button className={btnPrimary} disabled={!newName.trim()} onClick={() => void addPlace()}>Create</button></>}>
          <label className="block text-sm">{newPlace === 'city' ? 'City' : 'Territory'}
            <input autoFocus className={inputCls} aria-label={`New ${newPlace} name`} placeholder={newPlace === 'city' ? 'e.g., Kasur' : 'e.g., Main Bazar'} value={newName} onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && newName.trim()) void addPlace() }} />
          </label>
        </Modal>
      )}
    </>
  )
}
