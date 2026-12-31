import { useMemo, useState } from 'react'
import { useDialogDraft } from '@/lib/form-draft'
import { DraftNotice } from '@/components/ui/DraftNotice'
import { useAuth } from '@/auth/auth-store'
import { can } from '@/auth/permissions'
import { btn, btnPrimary, inputCls, Modal } from '@/components/ui/Modal'
import { useOnline } from '@/hooks/useOnline'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import { uuidv7 } from '@/sync/ids'
import { useBranchChoice } from '../shared/branch'
import { CustomerPicker } from '../sales/CustomerPicker'
import { FormDialog } from '../shared/FormDialog'
import {
  createProductBody, updateProductBody, validateProduct,
  type CategoryRow, type ManufacturerRow, type ProductRow, type ProductValues,
} from './api'
import { VendorPricing } from './VendorPricing'
import { Select } from '@/components/ui/Select'
import { typedPacking } from '@/lib/packing'

type Vendor = { id: string; company: string; branchId?: string; isActive?: boolean }
type Quick = 'manufacturer' | 'vendor' | 'category' | null

export function ProductFormDialog({ product, onClose }: { product?: ProductRow; onClose: () => void }) {
  const { record } = useAuth()
  const online = useOnline()
  const bc = useBranchChoice()
  const creating = !product
  const manufacturers = useApiQuery<ManufacturerRow[]>('/manufacturers')
  const categories = useApiQuery<CategoryRow[]>('/categories')
  const vendors = useApiQuery<Vendor[]>('/vendors')
  const allProducts = useApiQuery<ProductRow[]>('/products')
  const showVendor = creating && can(record, 'vendors:create')
  const priceLocked = !creating && !can(record, 'products:edit_prices')
  const [v, setV] = useState<ProductValues>({
    branchId: product?.branchId ?? bc.defaultBranchId, name: product?.name ?? '', genericName: product?.genericName ?? '',
    manufacturerId: product?.manufacturerId ?? '', vendorId: '', categoryId: product?.categoryId ?? '', barcode: product?.barcode ?? '',
    unit: product?.unit ?? '1', packing: product?.packing ?? '', description: product?.description ?? '', cp: product ? String(product.cp) : '', tp: product ? String(product.tp) : '',
    rp: product?.rp !== undefined ? String(product.rp) : '', minStockLevel: product?.minStockLevel !== undefined ? String(product.minStockLevel) : '',
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [failure, setFailure] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Manufacturer/vendor/category added offline from this form: the product (and its vendor link) wait for them.
  const [quickOps, setQuickOps] = useState<string[]>([])
  const [quick, setQuick] = useState<Quick>(null)
  const blank: ProductValues = { branchId: bc.defaultBranchId, name: '', genericName: '', manufacturerId: '', vendorId: '', categoryId: '', barcode: '', unit: '1', packing: '', description: '', cp: '', tp: '', rp: '', minStockLevel: '' }
  // A new product still equal to its starting values (only the branch preset) is not worth keeping.
  const draft = useDialogDraft<ProductValues>('product', creating, v, (d) => setV({ ...d, unit: d.unit || '1' }), (d) => (Object.keys(blank) as (keyof ProductValues)[]).every((k) => k === 'branchId' || k === 'unit' || !String(d[k] ?? '').trim()))
  const set = (k: keyof ProductValues, val: string) => setV((p) => ({ ...p, [k]: val }))
  // TP depends on CP and RP on TP, so changing a price re-checks its neighbours immediately (as the web form does).
  const setPrice = (k: 'cp' | 'tp' | 'rp', val: string) => {
    const next = { ...v, [k]: val }
    setV(next)
    const e = validateProduct(next, { creating, needVendor: showVendor, priceLocked: priceLocked || creating })
    setErrors((old) => {
      const out = { ...old }
      for (const f of ['cp', 'tp', 'rp'] as const) {
        if (e[f]) out[f] = e[f]
        else delete out[f]
      }
      return out
    })
  }

  // Manufacturers and vendors come from the product's own branch (a manufacturer with no branch is shared).
  const mfrs = useMemo(() => (v.branchId ? (manufacturers.data ?? []).filter((m) => m.isActive !== false && (!m.branchId || m.branchId === v.branchId)) : []), [manufacturers.data, v.branchId])
  const vend = useMemo(() => (v.branchId ? (vendors.data ?? []).filter((x) => x.isActive !== false && x.branchId === v.branchId) : []), [vendors.data, v.branchId])

  const save = async () => {
    const errs = validateProduct(v, { creating, needVendor: showVendor, priceLocked: priceLocked || creating })
    setErrors(errs)
    if (Object.keys(errs).length) return
    // One product per name in a branch (any letter case); the server enforces it too, this catches it before a queued save.
    const nameKey = v.name.trim().toLowerCase()
    const clash = (allProducts.data ?? []).find((p) => p.id !== product?.id && (p.branchId ?? '') === (product?.branchId ?? v.branchId) && p.name.trim().toLowerCase() === nameKey)
    if (clash && (creating || nameKey !== product!.name.trim().toLowerCase())) {
      setErrors({ ...errs, name: `A product named "${clash.name}" already exists` })
      return
    }
    setBusy(true)
    setFailure(null)
    try {
      if (creating) {
        const body = createProductBody(v)
        const r = await performWrite<{ id: string; cp: number }>({ label: `Add product ${v.name.trim()}`, type: 'products.post', entity: 'products', clientId: uuidv7(), dependsOn: quickOps.length ? quickOps : undefined, request: { method: 'POST', path: '/products', body, idFrom: 'id' } })
        if (v.vendorId) {
          // Saved offline, the link uses the product's local id and waits for it; sync swaps in the server id.
          const link = r.status === 'done'
            ? { productId: r.data.id, purchasePrice: r.data.cp, dependsOn: undefined }
            : { productId: r.clientId, purchasePrice: body.cp, dependsOn: [r.opId, ...quickOps] }
          // The product is saved; a failed vendor link must not undo it (the web app does the same).
          await performWrite({ label: 'Link vendor', type: 'vendor-products.post', entity: 'vendor-products', dependsOn: link.dependsOn, request: { method: 'POST', path: '/vendor-products', body: { vendorId: v.vendorId, productId: link.productId, purchasePrice: link.purchasePrice } } }).catch(() => undefined)
        }
      } else {
        const body = updateProductBody(v, product!, priceLocked)
        if (Object.keys(body).length) await performWrite({ label: `Edit product ${v.name.trim()}`, type: 'products.patch', entity: 'products', request: { method: 'PATCH', path: `/products/${product!.id}`, body } })
      }
      draft.clear()
      invalidateApi()
      onClose()
    } catch (e) {
      setFailure((e as Error).message)
      setBusy(false)
    }
  }

  const err = (k: string) => errors[k] && <span role="alert" className="text-xs text-red-600 dark:text-red-400">{errors[k]}</span>
  const text = (k: keyof ProductValues, label: string, extra: { type?: string; step?: string; disabled?: boolean; placeholder?: string } = {}) => (
    <div>
      <label className="block text-sm">{label}
        <input className={inputCls} type={extra.type ?? 'text'} step={extra.step} inputMode={extra.type === 'number' ? 'decimal' : undefined} disabled={extra.disabled} placeholder={extra.placeholder} value={v[k]} aria-invalid={!!errors[k]} onChange={(e) => {
          if (k === 'packing') {
            // The 's is always there: 12 shows 12's with the caret before the 's.
            const el = e.target
            const { text, caret } = typedPacking(el.value)
            set('packing', text)
            requestAnimationFrame(() => el.setSelectionRange(caret, caret))
          } else if (k === 'cp' || k === 'tp' || k === 'rp') setPrice(k, e.target.value)
          else set(k, e.target.value)
        }} />
      </label>
      {err(k)}
    </div>
  )

  return (
    <>
      <Modal title={creating ? 'Create Product' : 'Edit Product'} onClose={onClose} wide footer={<><button className={btn} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button></>}>
        {draft.resumed && <DraftNotice what="product" onDiscard={() => { draft.clear(); setV(blank); setErrors({}) }} />}
        {!online && <p className="text-xs text-neutral-500">You are offline. This is saved on this device and sent when you are back online.</p>}
        <label className="block text-sm">Branch
          <Select className={inputCls} value={v.branchId} disabled={!creating || !bc.canChoose} onChange={(e) => setV((p) => ({ ...p, branchId: e.target.value, manufacturerId: '', vendorId: '' }))}>
            <option value="">Select branch</option>
            {(creating ? bc.active : (record?.branches ?? [])).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
        </label>
        {err('branchId')}
        {text('name', 'Name', { placeholder: 'e.g., Panadol 500mg' })}
        {text('genericName', 'Generic name', { placeholder: 'e.g., Paracetamol' })}
        <div className="block text-sm"><span className="mb-1 block">Manufacturer{' '}<span className="text-red-600">*</span></span>
          <CustomerPicker label="Manufacturer" value={v.manufacturerId} emptyLabel={v.branchId ? 'Select manufacturer' : 'Select a branch first'} disabled={!v.branchId}
            options={[...mfrs.map((m) => ({ value: m.id, label: m.name })), ...(v.manufacturerId && !mfrs.some((m) => m.id === v.manufacturerId) ? [{ value: v.manufacturerId, label: product?.manufacturer?.name ?? v.manufacturerId }] : [])]}
            onChange={(id) => set('manufacturerId', id)} createLabel="Create new manufacturer" onCreate={can(record, 'manufacturers:create') && v.branchId ? () => setQuick('manufacturer') : undefined} />
        </div>
        {err('manufacturerId')}
        {showVendor && (
          <>
            <div className="block text-sm"><span className="mb-1 block">Vendor</span>
              <CustomerPicker label="Vendor" value={v.vendorId} emptyLabel={v.branchId ? 'Select vendor' : 'Select a branch first'} disabled={!v.branchId}
                options={vend.map((x) => ({ value: x.id, label: x.company }))} onChange={(id) => set('vendorId', id)} createLabel="Create new vendor" onCreate={v.branchId ? () => setQuick('vendor') : undefined} />
            </div>
            <span className="block text-xs text-neutral-500">Needed to purchase this product from the vendor.</span>
            {err('vendorId')}
          </>
        )}
        <div className="block text-sm"><span className="mb-1 block">Category</span>
          <CustomerPicker label="Category" value={v.categoryId} emptyLabel="None"
            options={[{ value: '', label: 'None' }, ...(categories.data ?? []).filter((c) => c.isActive !== false).map((c) => ({ value: c.id, label: c.name }))]}
            onChange={(id) => set('categoryId', id)} createLabel="Create new category" onCreate={can(record, 'products:create') ? () => setQuick('category') : undefined} />
        </div>
        {text('barcode', 'Barcode', { placeholder: 'Optional' })}
        {text('unit', 'Unit', { placeholder: 'e.g., tablet' })}
        {text('packing', 'Packing', { placeholder: "12's" })}
        <label className="block text-sm">Description (optional)
          <input className={inputCls} maxLength={500} placeholder="Shown on sale invoices" value={v.description} onChange={(e) => set('description', e.target.value)} />
        </label>
        {!creating && priceLocked && <p className="text-xs text-neutral-500">Prices are fixed; changing them needs the "edit prices" permission.</p>}
        {!creating && <div className="grid grid-cols-3 gap-2">
          {text('cp', 'CP', { type: 'number', step: '0.01', disabled: priceLocked, placeholder: '0.00' })}
          {text('tp', 'TP', { type: 'number', step: '0.01', disabled: priceLocked, placeholder: '0.00' })}
          {text('rp', 'RP', { type: 'number', step: '0.01', disabled: priceLocked, placeholder: 'Optional' })}
        </div>}
        {text('minStockLevel', 'Min stock level', { type: 'number', placeholder: 'Optional' })}
        {failure && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{failure}</p>}
        {product && <VendorPricing productId={product.id} />}
      </Modal>

      {quick && (
        <FormDialog
          title={quick === 'manufacturer' ? 'Create Manufacturer' : quick === 'vendor' ? 'Create Vendor' : 'Create Category'}
          fields={quick === 'manufacturer' ? [
            { name: 'name', label: 'Name', placeholder: 'e.g., GSK', required: 'Name is required', validate: (x) => (x.trim().length < 2 ? 'Too short' : undefined) },
            { name: 'branchId', label: 'Branch', type: 'select', required: 'Branch is required', disabled: !bc.canChoose, options: bc.active.map((b) => ({ value: b.id, label: b.isMain ? `${b.name} (Main)` : b.name })) },
            { name: 'country', label: 'Country', placeholder: 'Optional' },
            { name: 'contactPhone', label: 'Contact phone', type: 'tel', placeholder: 'Optional' },
            { name: 'website', label: 'Website', placeholder: 'Optional' },
          ] : quick === 'vendor' ? [
            { name: 'company', label: 'Company', placeholder: 'e.g., City Pharma Distributors', required: 'Company is required', validate: (x) => (x.trim().length < 2 ? 'Too short' : undefined) },
            { name: 'branchId', label: 'Branch', type: 'select', required: 'Branch is required', disabled: !bc.canChoose, options: bc.active.map((b) => ({ value: b.id, label: b.isMain ? `${b.name} (Main)` : b.name })) },
            { name: 'distributorType', label: 'Type', placeholder: 'e.g., Distributor, Wholesaler' },
            { name: 'contactName', label: 'Contact name', placeholder: 'Optional' },
            { name: 'contactPhone', label: 'Contact phone', type: 'tel', placeholder: 'Optional' },
            { name: 'address', label: 'Address', placeholder: 'Optional' },
          ] : [{ name: 'name', label: 'Name', required: 'Name is required' }]}
          initial={{ name: '', company: '', branchId: v.branchId, country: '', contactPhone: '', website: '', distributorType: '', contactName: '', address: '' }}
          altSubmit={quick === 'manufacturer' && can(record, 'vendors:create') ? { label: 'Save as Manufacturer + Vendor', values: { alsoCreateVendor: 'true' } } : undefined}
          onClose={() => setQuick(null)}
          onSubmit={async (f) => {
            const opt = (x?: string) => (x?.trim() ? x.trim() : undefined)
            const r = quick === 'manufacturer'
              ? await performWrite<{ id: string }>({ label: 'Add manufacturer', type: 'manufacturers.post', entity: 'manufacturers', clientId: uuidv7(), request: { method: 'POST', path: '/manufacturers', body: { name: f.name.trim(), branchId: f.branchId, country: opt(f.country), contactPhone: opt(f.contactPhone), website: opt(f.website), ...(f.alsoCreateVendor === 'true' ? { alsoCreateVendor: true } : {}) }, idFrom: 'id' } })
              : quick === 'vendor'
                ? await performWrite<{ id: string }>({ label: 'Add vendor', type: 'vendors.post', entity: 'vendors', clientId: uuidv7(), request: { method: 'POST', path: '/vendors', body: { company: f.company.trim(), branchId: f.branchId, distributorType: opt(f.distributorType), contactName: opt(f.contactName), contactPhone: opt(f.contactPhone), address: opt(f.address) }, idFrom: 'id' } })
                : await performWrite<{ id: string }>({ label: 'Add category', type: 'categories.post', entity: 'categories', clientId: uuidv7(), request: { method: 'POST', path: '/categories', body: { name: f.name.trim() }, idFrom: 'id' } })
            invalidateApi()
            // Offline it is picked by its local id; sync swaps in the server id once it is created.
            set(quick === 'manufacturer' ? 'manufacturerId' : quick === 'vendor' ? 'vendorId' : 'categoryId', r.status === 'done' ? r.data.id : r.clientId)
            if (r.status === 'queued') setQuickOps((ops) => [...ops, r.opId])
            setQuick(null)
          }}
        />
      )}
    </>
  )
}
