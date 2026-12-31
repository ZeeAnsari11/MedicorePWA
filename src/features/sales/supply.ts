/** The longest period a supply sheet may cover (the API rejects more). */
export const SUPPLY_MAX_DAYS = 62
/** `city` / `territory` filter values for customers (and walk-in sales) without one. */
export const NO_CITY_FILTER = '__no_city__'
export const NO_TERRITORY_FILTER = '__no_territory__'

export type SupplyQuery = {
  from?: string; to?: string; branchId?: string; invoiceFrom?: string; invoiceTo?: string
  city?: string[]; territory?: string[]; orderBookerIds?: string[]; customerIds?: string[]; manufacturerIds?: string[]
  /** Leave walk-in sales (no customer, or the walk-in customer) out. */
  excludeWalkIn?: boolean
}
export type SupplyFilters = { cities?: string[]; territories?: string[]; places?: { city: string; territory: string }[]; manufacturers?: { id: string; name: string }[] }

function params(q: SupplyQuery): string {
  const out = new URLSearchParams()
  if (q.from) out.set('from', q.from)
  if (q.to) out.set('to', q.to)
  if (q.branchId) out.set('branchId', q.branchId)
  if (q.invoiceFrom) out.set('invoiceFrom', q.invoiceFrom)
  if (q.invoiceTo) out.set('invoiceTo', q.invoiceTo)
  if (q.city?.length) out.set('city', q.city.join(','))
  if (q.territory?.length) out.set('territory', q.territory.join(','))
  if (q.orderBookerIds?.length) out.set('orderBookerIds', q.orderBookerIds.join(','))
  if (q.customerIds?.length) out.set('customerIds', q.customerIds.join(','))
  if (q.manufacturerIds?.length) out.set('manufacturerIds', q.manufacturerIds.join(','))
  if (q.excludeWalkIn) out.set('excludeWalkIn', 'true')
  return out.toString()
}
export const supplyLedgerPath = (q: SupplyQuery) => `/reports/supply-ledger?${params(q)}`
export const supplySummaryPath = (q: SupplyQuery) => `/reports/supply-summary?${params(q)}`
export const supplyInvoicesPath = (q: SupplyQuery) => `/reports/supply-invoices?${params(q)}`
export const supplyProductSummaryPath = (q: SupplyQuery) => `/reports/supply-product-summary?${params(q)}`

/** The territories used with the ticked cities, sorted, with the "no territory" choice last. */
export function territoriesOfCities(cities: string[], places: { city: string; territory: string }[]): string[] {
  const ticked = new Set(cities.map((c) => (c === NO_CITY_FILTER ? '' : c.trim().toLowerCase())))
  const names = new Map<string, string>()
  for (const p of places) {
    const key = p.territory.trim().toLowerCase()
    if (key && ticked.has(p.city.trim().toLowerCase()) && !names.has(key)) names.set(key, p.territory.trim())
  }
  return [...[...names.values()].sort((a, b) => a.localeCompare(b)), NO_TERRITORY_FILTER]
}

const pad = (n: number) => String(n).padStart(2, '0')
const day = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export type Preset = 'today' | 'week' | 'month' | 'custom'
export function presetRange(preset: Exclude<Preset, 'custom'>, now = new Date()): { from: string; to: string } {
  if (preset === 'today') return { from: day(now), to: day(now) }
  if (preset === 'week') {
    const monday = new Date(now) // Monday to today
    monday.setDate(now.getDate() - ((now.getDay() + 6) % 7))
    return { from: day(monday), to: day(now) }
  }
  return { from: day(new Date(now.getFullYear(), now.getMonth(), 1)), to: day(now) }
}

/** What stops a sheet being made (the web's messages), or null. */
export function supplyProblem(o: { branchId: string | null; ready: boolean; cities: number; territories: number; manufacturerCount: number; manufacturers: number; invoiceFrom: string; invoiceTo: string; range: { from: string; to: string } }): string | null {
  const byInvoice = !!(o.invoiceFrom || o.invoiceTo)
  const days = (new Date(o.range.to).getTime() - new Date(o.range.from).getTime()) / 86_400_000
  if (!o.branchId) return 'Choose a branch first: invoice numbers repeat across branches.'
  if (!o.ready) return 'Loading cities…'
  if (o.cities === 0) return 'Select at least one city.'
  if (o.territories === 0) return 'Select at least one territory.'
  if (o.manufacturerCount > 0 && o.manufacturers === 0) return 'Select at least one manufacturer.'
  if (o.invoiceFrom && o.invoiceTo && Number(o.invoiceFrom) > Number(o.invoiceTo)) return 'Invoice "from" is after "to".'
  if (byInvoice) return null
  if (!o.range.from || !o.range.to) return 'Choose both dates.'
  if (days < 0) return '"From" is after "To".'
  if (days > SUPPLY_MAX_DAYS) return `Choose a period of at most ${SUPPLY_MAX_DAYS} days.`
  return null
}
