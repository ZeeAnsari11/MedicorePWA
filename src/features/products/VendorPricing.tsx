import { moneyAmount } from '@/lib/money'
import { useState } from 'react'
import { btn, btnPrimary, inputCls } from '@/components/ui/Modal'
import { useOnline } from '@/hooks/useOnline'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import type { VendorProductRow } from './api'

type Vendor = { id: string; company: string; isActive?: boolean }

/** Vendors that sell this product and what each charges (web: vendor-pricing-section). */
export function VendorPricing({ productId }: { productId: string }) {
  const online = useOnline()
  const links = useApiQuery<VendorProductRow[]>('/vendor-products', { productId })
  const vendors = useApiQuery<Vendor[]>('/vendors')
  const [vendorId, setVendorId] = useState('')
  const [price, setPrice] = useState('')
  const [editing, setEditing] = useState<{ id: string; price: string } | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const linked = new Set((links.data ?? []).map((l) => l.vendorId))
  const available = (vendors.data ?? []).filter((v) => !linked.has(v.id))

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
  const valid = (s: string) => s.trim() !== '' && !Number.isNaN(Number(s)) && Number(s) >= 0

  return (
    <section aria-label="Vendor pricing" className="space-y-2 rounded-lg border border-neutral-300 p-3 dark:border-neutral-700">
      <p className="text-sm font-medium">Vendor pricing</p>
      <p className="text-xs text-neutral-500">Vendors that sell this product, and what each one charges.</p>
      {(links.data ?? []).length === 0 && <p className="text-sm text-neutral-500">No vendors linked yet.</p>}
      {(links.data ?? []).map((l) => (
        <div key={l.id} className={`flex flex-wrap items-center gap-2 rounded border border-neutral-200 px-2 py-1.5 text-sm dark:border-neutral-800 ${l.isActive ? '' : 'opacity-60'}`}>
          <span className="min-w-0 flex-1 truncate">{l.vendor?.company ?? l.vendorId}</span>
          {editing?.id === l.id ? (
            <>
              <input className={`${inputCls} w-24`} type="number" step="0.01" min={0} aria-label="Purchase price" value={editing.price} onChange={(e) => setEditing({ id: l.id, price: e.target.value })} />
              <button className={btn} disabled={!online} onClick={async () => { if (!valid(editing.price)) return setMessage('Enter a valid price'); if (await send('Edit vendor price', 'PATCH', `/vendor-products/${l.id}`, { purchasePrice: Number(editing.price) })) setEditing(null) }}>Save</button>
              <button className={btn} onClick={() => setEditing(null)}>Cancel</button>
            </>
          ) : (
            <button className="tabular-nums underline" disabled={!online} onClick={() => setEditing({ id: l.id, price: String(l.purchasePrice) })}>{l.purchasePrice > 0 ? moneyAmount(l.purchasePrice) : 'Not set'}</button>
          )}
          <button className={btn} disabled={!online || l.isPreferred} onClick={() => void send('Prefer vendor', 'PATCH', `/vendor-products/${l.id}`, { isPreferred: true })}>{l.isPreferred ? '★ Preferred' : '☆ Prefer'}</button>
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={l.isActive} disabled={!online} onChange={(e) => void send('Set vendor active', 'PATCH', `/vendor-products/${l.id}`, { isActive: e.target.checked })} /> Active</label>
          <button className={`${btn} text-red-700 dark:text-red-400`} disabled={!online} onClick={() => void send('Remove vendor link', 'DELETE', `/vendor-products/${l.id}`)}>Remove</button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <select className={`${inputCls} flex-1`} aria-label="Vendor to add" value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
          <option value="">Select vendor</option>
          {available.map((v) => <option key={v.id} value={v.id}>{v.company}</option>)}
        </select>
        <input className={`${inputCls} w-28`} type="number" step="0.01" min={0} placeholder="Price (optional)" aria-label="New vendor price" value={price} onChange={(e) => setPrice(e.target.value)} />
        <button className={btnPrimary} disabled={!online} onClick={async () => { if (!vendorId || (price.trim() !== '' && !valid(price))) return setMessage(vendorId ? 'Enter a valid price, or leave it empty' : 'Pick a vendor'); if (await send('Link vendor', 'POST', '/vendor-products', { vendorId, productId, ...(price.trim() !== '' ? { purchasePrice: Number(price) } : {}) })) { setVendorId(''); setPrice('') } }}>Add</button>
      </div>
      {message && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{message}</p>}
    </section>
  )
}
