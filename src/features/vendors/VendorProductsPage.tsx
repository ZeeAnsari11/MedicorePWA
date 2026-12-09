import { wholeAmount } from '@/lib/money'
import { useState } from 'react'
import { useAuth } from '@/auth/auth-store'
import { can } from '@/auth/permissions'
import { DataNotice } from '@/components/ui/DataNotice'
import { btnPrimary, inputCls } from '@/components/ui/Modal'
import { EmptyState, LoadingState } from '@/components/ui/States'
import { useOnline } from '@/hooks/useOnline'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import type { ProductRow, VendorProductRow } from '../products/api'
import type { Vendor } from './VendorsPage'

/** A vendor's linked products and prices; link an existing product, edit the price, mark preferred/active, unlink. */
export default function VendorProductsPage() {
  const { record } = useAuth()
  const online = useOnline()
  const vendors = useApiQuery<Vendor[]>('/vendors')
  const [vendorId, setVendorId] = useState('')
  const links = useApiQuery<VendorProductRow[]>(vendorId ? '/vendor-products' : null, { vendorId })
  const products = useApiQuery<ProductRow[]>('/products')
  const [productId, setProductId] = useState('')
  const [price, setPrice] = useState('')
  const [edit, setEdit] = useState<{ id: string; price: string } | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const canLink = can(record, 'vendors:create')
  const canEdit = can(record, 'vendors:update')
  const linked = new Set((links.data ?? []).map((l) => l.productId))
  const valid = (s: string) => s.trim() !== '' && !Number.isNaN(Number(s)) && Number(s) >= 0

  const send = async (label: string, method: 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown) => {
    setMessage(null)
    try {
      await performWrite({ label, type: `vendor-products.${method.toLowerCase()}`, entity: 'vendor-products', replaySafe: false, request: { method, path, body } })
      invalidateApi()
      return true
    } catch (e) {
      setMessage((e as Error).message)
      return false
    }
  }

  return (
    <section className="space-y-4">
      <h1 className="text-xl font-semibold">Vendor products</h1>
      <select className={inputCls} aria-label="Vendor" value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
        <option value="">Select a vendor</option>
        {(vendors.data ?? []).filter((v) => v.isActive).map((v) => <option key={v.id} value={v.id}>{v.company}</option>)}
      </select>
      <DataNotice fromCache={links.fromCache} cachedAt={links.cachedAt} />
      {message && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{message}</p>}
      {!vendorId ? <EmptyState title="Select a vendor" hint="See the products it sells and their prices" /> : links.loading && !links.data ? <LoadingState /> : (
        <>
          {(links.data ?? []).length === 0 && <EmptyState title="No products linked" hint="Link a product below" />}
          <ul className="space-y-2">
            {(links.data ?? []).map((l) => (
              <li key={l.id} className={`rounded-lg border border-neutral-300 p-3 text-sm dark:border-neutral-700 ${l.isActive ? '' : 'opacity-60'}`} data-testid={`link-${l.id}`}>
                <p className="font-medium">{l.product?.name ?? l.productId}{l.isPreferred && <span className="ml-2 text-xs text-teal-700">★ Preferred</span>}</p>
                {edit?.id === l.id ? (
                  <div className="mt-2 flex gap-2">
                    <input className={`${inputCls} w-28`} type="number" step="0.01" min={0} aria-label="Purchase price" value={edit.price} onChange={(e) => setEdit({ id: l.id, price: e.target.value })} />
                    <button className={btnPrimary} disabled={!online} onClick={async () => { if (!valid(edit.price)) return setMessage('Enter a valid price'); if (await send('Edit vendor price', 'PATCH', `/vendor-products/${l.id}`, { purchasePrice: Number(edit.price) })) setEdit(null) }}>Save</button>
                  </div>
                ) : (
                  <p className="text-neutral-500">Purchase price Rs. {wholeAmount(l.purchasePrice)}{l.vendorSku ? ` · SKU ${l.vendorSku}` : ''}</p>
                )}
                {canEdit && (
                  <div className="mt-2 flex flex-wrap gap-2 text-sm">
                    <button className="rounded-lg border border-neutral-300 px-3 py-1.5 dark:border-neutral-600" disabled={!online} onClick={() => setEdit({ id: l.id, price: String(l.purchasePrice) })}>Edit price</button>
                    <button className="rounded-lg border border-neutral-300 px-3 py-1.5 dark:border-neutral-600" disabled={!online || l.isPreferred} onClick={() => void send('Prefer', 'PATCH', `/vendor-products/${l.id}`, { isPreferred: true })}>Mark preferred</button>
                    <button className="rounded-lg border border-neutral-300 px-3 py-1.5 dark:border-neutral-600" disabled={!online} onClick={() => void send('Set active', 'PATCH', `/vendor-products/${l.id}`, { isActive: !l.isActive })}>{l.isActive ? 'Deactivate' : 'Activate'}</button>
                    <button className="rounded-lg border border-neutral-300 px-3 py-1.5 text-red-700 dark:border-neutral-600 dark:text-red-400" disabled={!online} onClick={() => void send('Unlink product', 'DELETE', `/vendor-products/${l.id}`)}>Unlink</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {canLink && (
            <div className="flex flex-wrap gap-2">
              <select className={`${inputCls} flex-1`} aria-label="Product to link" value={productId} onChange={(e) => { setProductId(e.target.value); const p = (products.data ?? []).find((x) => x.id === e.target.value); if (p) setPrice(String(p.cp)) }}>
                <option value="">Select product</option>
                {(products.data ?? []).filter((p) => !linked.has(p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <input className={`${inputCls} w-28`} type="number" step="0.01" min={0} placeholder="Price" aria-label="Link price" value={price} onChange={(e) => setPrice(e.target.value)} />
              <button className={btnPrimary} disabled={!online} onClick={async () => { if (!productId || !valid(price)) return setMessage('Pick a product and enter a valid price'); if (await send('Link product', 'POST', '/vendor-products', { vendorId, productId, purchasePrice: Number(price) })) { setProductId(''); setPrice('') } }}>Link product</button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
