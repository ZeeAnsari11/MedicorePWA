import { useMemo, useState } from 'react'
import { useAuth } from '@/auth/auth-store'
import { btn, btnPrimary, inputCls, Modal } from '@/components/ui/Modal'
import { MultiSelect } from '@/components/ui/MultiSelect'
import { useOnline } from '@/hooks/useOnline'
import { useApiQuery } from '@/offline/query'
import type { CityRow, CustomerRow, TerritoryRow } from '../customers/api'
import { can } from '@/auth/permissions'
import { useBranchChoice } from '../shared/branch'
import { LocationQuickCreate } from './LocationQuickCreate'
import type { OrderBooker } from './api'
import { openPdf } from './openPdf'
import { NO_CITY_FILTER, NO_TERRITORY_FILTER, presetRange, supplyInvoicesPath, supplyLedgerPath, supplyProblem, supplyProductSummaryPath, supplySummaryPath, territoriesOfCities, type Preset, type SupplyFilters, type SupplyQuery } from './supply'
import { Select } from '@/components/ui/Select'

const PRESETS: [Preset, string][] = [['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['custom', 'Custom']]
const merged = (used: string[], listed: string[]) => [...new Set([...used, ...listed])].sort((a, b) => a.localeCompare(b))

/** Filters for the Supply Ledger, Supply Summary and Product Summary PDFs (made by the server, so they need a connection). */
export function SupplyReportsDialog({ pageBranchId, canPickBookers, onClose }: { pageBranchId: string | null; canPickBookers: boolean; onClose: () => void }) {
  const { record } = useAuth()
  const online = useOnline()
  const bc = useBranchChoice()
  const [preset, setPreset] = useState<Preset>('today')
  const [range, setRange] = useState(() => presetRange('today'))
  const [invoiceFrom, setInvoiceFrom] = useState('')
  const [invoiceTo, setInvoiceTo] = useState('')
  // Everything starts ticked: what is stored is what was unticked, so new cities and territories arrive ticked.
  const [offCities, setOffCities] = useState<string[]>([])
  const [offTerritories, setOffTerritories] = useState<string[]>([])
  const [offManufacturers, setOffManufacturers] = useState<string[]>([])
  const [bookerIds, setBookerIds] = useState<string[]>([])
  const [customerIds, setCustomerIds] = useState<string[]>([])
  const [excludeWalkIn, setExcludeWalkIn] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState<'city' | 'territory' | null>(null)

  // The sheet is for one branch: what the user picked, else the Sales page's branch, else the main branch.
  const main = (record?.branches ?? []).find((b) => b.isMain && b.isActive) ?? bc.active[0]
  const branchId = bc.lockedBranchId ?? picked ?? pageBranchId ?? main?.id ?? null
  const scope = { branch: branchId }
  const filters = useApiQuery<SupplyFilters>('/reports/supply/filters', branchId ? { branchId } : undefined, scope)
  const bookers = useApiQuery<OrderBooker[]>(canPickBookers ? '/sales/order-bookers' : null, branchId ? { branchId } : undefined, scope)
  const customers = useApiQuery<CustomerRow[]>('/customers', branchId ? { branchId } : undefined, scope)
  const cityList = useApiQuery<CityRow[]>('/locations/cities', branchId ? { branchId } : undefined, scope)
  const territoryList = useApiQuery<TerritoryRow[]>('/locations/territories', branchId ? { branchId } : undefined, scope)

  const cityActive = (cityList.data ?? []).filter((c) => c.isActive)
  const cityValues = [...merged(filters.data?.cities ?? [], cityActive.map((c) => c.name)), NO_CITY_FILTER]
  const cities = cityValues.filter((c) => !offCities.includes(c))
  // Territories follow the ticked cities: unticking a city removes its territories from the list.
  const cityName = new Map((cityList.data ?? []).map((c) => [c.id, c.name]))
  const places = [...(filters.data?.places ?? []), ...(territoryList.data ?? []).filter((t) => t.isActive && cityName.has(t.cityId)).map((t) => ({ city: cityName.get(t.cityId)!, territory: t.name }))]
  const territoryValues = territoriesOfCities(cities, places)
  const territories = territoryValues.filter((t) => !offTerritories.includes(t))
  const manufacturerValues = (filters.data?.manufacturers ?? []).map((m) => m.id)
  const manufacturers = manufacturerValues.filter((m) => !offManufacturers.includes(m))
  const byInvoice = !!(invoiceFrom || invoiceTo)
  const canCreate = can(record, 'locations:create') && !!branchId
  const tickedCity = cityActive.find((c) => cities.length === 1 && c.name.toLowerCase() === cities[0].toLowerCase())
  const customerOptions = useMemo(() => (customers.data ?? []).map((c) => ({ value: c.id, label: c.territory ? `${c.name} (${c.territory})` : c.name })), [customers.data])

  const problem = supplyProblem({ branchId, ready: !!filters.data, cities: cities.length, territories: territories.length, manufacturerCount: manufacturerValues.length, manufacturers: manufacturers.length, invoiceFrom, invoiceTo, range })
  const query: SupplyQuery = {
    from: byInvoice ? undefined : range.from, to: byInvoice ? undefined : range.to, branchId: branchId ?? undefined,
    invoiceFrom: invoiceFrom || undefined, invoiceTo: invoiceTo || undefined, city: cities, territory: territories, orderBookerIds: bookerIds, customerIds,
    // Only sent when some are unticked: all ticked means every manufacturer.
    manufacturerIds: manufacturers.length === manufacturerValues.length ? undefined : manufacturers,
    excludeWalkIn: excludeWalkIn || undefined,
  }

  const chooseBranch = (id: string) => {
    setPicked(id)
    // City, territory, booker and customer lists belong to a branch, so earlier picks no longer apply.
    setOffCities([]); setOffTerritories([]); setOffManufacturers([]); setBookerIds([]); setCustomerIds([])
  }
  const clear = () => { setInvoiceFrom(''); setInvoiceTo(''); setOffCities([]); setOffTerritories([]); setOffManufacturers([]); setBookerIds([]); setCustomerIds([]); setExcludeWalkIn(false) }
  const open = async (path: string) => {
    setOpening(true); setError(null)
    try { await openPdf(path) } catch (e) { setError((e as Error).message) } finally { setOpening(false) }
  }
  const off = problem !== null || opening || !online

  return (
    <Modal title="Supply reports" onClose={onClose} wide footer={<div className="flex w-full flex-wrap items-center justify-end gap-1.5">
      <button className={`${btn} px-2! text-xs!`} disabled={off} onClick={() => void open(supplyInvoicesPath(query))}>Print Invoices</button>
      <button className={`${btn} px-2! text-xs!`} disabled={off} onClick={() => void open(supplyProductSummaryPath(query))}>Product Summary</button>
      <button className={`${btn} px-2! text-xs!`} disabled={off} onClick={() => void open(supplySummaryPath(query))}>Supply Summary</button>
      <button className={`${btnPrimary} px-2! text-xs!`} disabled={off} onClick={() => void open(supplyLedgerPath(query))}>Supply Ledger</button>
    </div>}>
      <p className="text-sm text-neutral-500">Printable sheets for the supply run: the invoices themselves, their lines, and a summary to collect against.</p>
      {!online && <p role="status" className="text-xs text-neutral-500">The sheets are made by the server, so they need a connection.</p>}
      {bc.canChoose && (
        <label className="block text-sm">Branch
          <Select className={inputCls} aria-label="Branch" value={branchId ?? ''} onChange={(e) => chooseBranch(e.target.value)}>
            <option value="">Select branch</option>
            {bc.active.map((b) => <option key={b.id} value={b.id}>{b.isMain ? `${b.name} (Main)` : b.name}</option>)}
          </Select>
        </label>
      )}
      <div className="space-y-2 text-sm">
        <p>Period</p>
        {byInvoice && <p className="text-xs text-neutral-500">Not applied while an invoice number range is set.</p>}
        <div className={`space-y-2 ${byInvoice ? 'pointer-events-none opacity-50' : ''}`} aria-disabled={byInvoice}>
          <div className="flex flex-wrap gap-2">
            {PRESETS.map(([p, label]) => <button key={p} type="button" className={preset === p ? btnPrimary : btn} onClick={() => { setPreset(p); if (p !== 'custom') setRange(presetRange(p)) }}>{label}</button>)}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label>From<input className={inputCls} type="date" value={range.from} max={range.to || undefined} onChange={(e) => { setPreset('custom'); setRange((r) => ({ ...r, from: e.target.value })) }} /></label>
            <label>To<input className={inputCls} type="date" value={range.to} min={range.from || undefined} onChange={(e) => { setPreset('custom'); setRange((r) => ({ ...r, to: e.target.value })) }} /></label>
          </div>
        </div>
      </div>
      <div className="text-sm">
        <p>Invoice number (optional)</p>
        <div className="flex items-center gap-2">
          <input className={inputCls} inputMode="numeric" placeholder="From" aria-label="Invoice from" value={invoiceFrom} onChange={(e) => setInvoiceFrom(e.target.value.replace(/\D/g, ''))} />
          <span className="text-neutral-500">to</span>
          <input className={inputCls} inputMode="numeric" placeholder="To" aria-label="Invoice to" value={invoiceTo} onChange={(e) => setInvoiceTo(e.target.value.replace(/\D/g, ''))} />
        </div>
      </div>
      <div className="flex items-center justify-between text-sm">
        <p>Filters</p>
        <button type="button" className="text-teal-700 dark:text-teal-300" onClick={clear}>Clear all</button>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <MultiSelect label="City" allLabel="All cities" onCreateNew={canCreate && online ? () => setCreating('city') : undefined} createLabel="Create city" options={cityValues.map((v) => ({ value: v, label: v === NO_CITY_FILTER ? 'No city' : v }))} value={cities} onChange={(next) => setOffCities(cityValues.filter((c) => !next.includes(c)))} />
        <MultiSelect label="Territory" allLabel="All territories" onCreateNew={canCreate && online ? () => setCreating('territory') : undefined} createLabel="Create territory" options={territoryValues.map((v) => ({ value: v, label: v === NO_TERRITORY_FILTER ? 'No territory' : v }))} value={territories} onChange={(next) => setOffTerritories(territoryValues.filter((t) => !next.includes(t)))} />
        {canPickBookers && <MultiSelect label="Order Booker" options={(bookers.data ?? []).map((b) => ({ value: b.id, label: b.name }))} value={bookerIds} onChange={setBookerIds} />}
        <MultiSelect label="Manufacturer" allLabel="All manufacturers" options={(filters.data?.manufacturers ?? []).map((m) => ({ value: m.id, label: m.name }))} value={manufacturers} onChange={(next) => setOffManufacturers(manufacturerValues.filter((m) => !next.includes(m)))} />
        <MultiSelect label="Customer" selectAll={false} options={customerOptions} value={customerIds} onChange={setCustomerIds} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" role="switch" checked={excludeWalkIn} onChange={(e) => setExcludeWalkIn(e.target.checked)} />Exclude walk-in customers</label>
      </div>
      {creating && (
        <LocationQuickCreate kind={creating} branchId={branchId} cityChoices={cityActive} defaultCityId={tickedCity?.id} onClose={() => setCreating(null)}
          onCreated={(n) => (creating === 'city' ? setOffCities((xs) => xs.filter((x) => x !== n)) : setOffTerritories((xs) => xs.filter((x) => x !== n)))} />
      )}
      {(problem || error) && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error ?? problem}</p>}
    </Modal>
  )
}
