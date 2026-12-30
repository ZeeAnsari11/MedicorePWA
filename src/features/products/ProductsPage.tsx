import { moneyAmount, priceAmount, roundPrice } from '@/lib/money'
import { useMemo, useState } from 'react'
import { useAuth } from '@/auth/auth-store'
import { can } from '@/auth/permissions'
import { DataNotice } from '@/components/ui/DataNotice'
import { matchesStatus, StatusFilterSelect, type StatusFilter } from '@/components/ui/StatusFilter'
import { FilterPanel, FilterToggle } from '@/components/ui/FilterPanel'
import { btn, btnPrimary, cardCls, inputCls } from '@/components/ui/Modal'
import { ReportButton } from '@/components/ui/ReportButton'
import { dealerPriceFromCp } from '../purchases/lines'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States'
import { useOnline } from '@/hooks/useOnline'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import type { ManufacturerRow, ProductRow, ProductVendorSummary } from './api'
import { BarcodeDialog } from './BarcodeDialog'
import { ProductFormDialog } from './ProductFormDialog'
import { Select } from '@/components/ui/Select'
import { formatPacking } from '@/lib/packing'

const money = (n?: number) => (typeof n === 'number' ? moneyAmount(n) : '—')

export default function ProductsPage() {
  const { record } = useAuth()
  const online = useOnline()
  const products = useApiQuery<ProductRow[]>('/products')
  const summary = useApiQuery<ProductVendorSummary[]>('/vendor-products/summary')
  const manufacturers = useApiQuery<ManufacturerRow[]>('/manufacturers')
  const [search, setSearch] = useState('')
  const [mfr, setMfr] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [dialog, setDialog] = useState<{ product?: ProductRow } | null>(null)
  const [labels, setLabels] = useState<ProductRow | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const canCreate = can(record, 'products:create')
  const canUpdate = can(record, 'products:update')
  const vendorsOf = useMemo(() => new Map((summary.data ?? []).map((s) => [s.productId, s.vendors])), [summary.data])

  const rows = useMemo(() => {
    const s = search.trim().toLowerCase()
    return (products.data ?? [])
      .filter((p) => (!mfr || p.manufacturerId === mfr) && matchesStatus(statusFilter, p.status === 'ACTIVE') && (!s || p.name.toLowerCase().includes(s) || (p.genericName ?? '').toLowerCase().includes(s) || (p.barcode ?? '').toLowerCase().includes(s)))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [products.data, search, mfr, statusFilter])

  const setStatus = async (p: ProductRow) => {
    setMessage(null)
    try {
      await performWrite({ label: `${p.status === 'ACTIVE' ? 'Discontinue' : 'Reactivate'} ${p.name}`, type: 'products.status', entity: 'products', request: { method: 'PATCH', path: `/products/${p.id}/status`, body: { status: p.status === 'ACTIVE' ? 'DISCONTINUED' : 'ACTIVE' } } })
      invalidateApi()
    } catch (e) {
      setMessage((e as Error).message)
    }
  }

  return (
    <section className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div><h1 className="text-xl font-semibold">Products</h1><p className="text-sm text-neutral-500">Your pharmaceutical product catalog</p></div>
        <FilterToggle />
      </div>
      <div className="flex gap-2">
        <div className="flex flex-1 gap-2 [&>*]:flex-1">
          <ReportButton title="Products"
            rows={rows.map((p) => ({ Name: p.name, 'Generic name': p.genericName ?? '', Manufacturer: p.manufacturer?.name ?? '', Category: p.category?.name ?? '', Barcode: p.barcode ?? '', Unit: p.unit, TP: roundPrice(p.tp), CP: roundPrice(p.cp), DP: dealerPriceFromCp(p.cp), RP: Math.round(p.rp ?? 0), 'Min stock': p.minStockLevel ?? '', Status: p.status }))} />
          {canCreate && <button className={btnPrimary} onClick={() => setDialog({})}>New product</button>}
        </div>
      </div>
      <input className={inputCls} type="search" aria-label="Search products" placeholder="Search name, generic name or barcode" value={search} onChange={(e) => setSearch(e.target.value)} />
      <FilterPanel activeCount={(mfr ? 1 : 0) + (statusFilter !== 'all' ? 1 : 0)}>
        <Select className={`${inputCls} w-full`} aria-label="Manufacturer" value={mfr} onChange={(e) => setMfr(e.target.value)}>
          <option value="">All manufacturers</option>
          {(manufacturers.data ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </Select>
        <StatusFilterSelect value={statusFilter} onChange={setStatusFilter} allLabel="All products" />
      </FilterPanel>
      <DataNotice fromCache={products.fromCache} cachedAt={products.cachedAt} />
      {!online && (canCreate || canUpdate) && <p className="text-xs text-neutral-500">You are offline. This is saved on this device and sent when you are back online.</p>}
      {message && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{message}</p>}

      {products.error && !products.data ? (
        <ErrorState title="Failed to load products" detail={products.error.message} onRetry={() => void products.refresh()} />
      ) : products.loading && !products.data ? (
        <LoadingState />
      ) : (products.data ?? []).length === 0 ? (
        <EmptyState title="No products yet" hint="Add your first product to the catalog" />
      ) : rows.length === 0 ? (
        <EmptyState title="No matching products" hint="Try a different search or manufacturer" />
      ) : (
        <ul className="space-y-2">
          {rows.map((p) => (
            <li key={p.id} className={`${cardCls} ${p.status === 'ACTIVE' ? '' : 'opacity-60'}`} data-testid={`product-${p.id}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold">{p.name}</p>
                  <p className="text-neutral-500">{[p.genericName, p.manufacturer?.name, formatPacking(p.packing)].filter(Boolean).join(' · ')}</p>
                  <p className="text-neutral-500">Unit {p.unit}{p.barcode ? ` · ${p.barcode}` : ''}</p>
                  <p className="text-neutral-500">TP {priceAmount(p.tp)} · CP {priceAmount(p.cp)} · RP {money(p.rp)}</p>
                  {(vendorsOf.get(p.id) ?? []).length > 0 && <p className="text-neutral-500">Vendors: {vendorsOf.get(p.id)!.map((v) => v.company).join(', ')}</p>}
                </div>
                <span className="shrink-0 rounded-full bg-neutral-100 px-2 py-0.5 text-xs dark:bg-neutral-800">{p.status}</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                {canUpdate && <button className={btn} onClick={() => setDialog({ product: p })}>Edit</button>}
                <button className={btn} onClick={() => setLabels(p)}>Print barcode</button>
                {canUpdate && <button className={btn} onClick={() => void setStatus(p)}>{p.status === 'ACTIVE' ? 'Discontinue' : 'Reactivate'}</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {dialog && <ProductFormDialog product={dialog.product} onClose={() => setDialog(null)} />}
      {labels && <BarcodeDialog product={labels} onClose={() => setLabels(null)} />}
    </section>
  )
}
