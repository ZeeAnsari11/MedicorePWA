import { useRef, useState } from 'react'
import { uuidv7 } from '@/sync/ids'
import { ApiError } from '@/api/client'
import { useAuth } from '@/auth/auth-store'
import { btn, btnPrimary, inputCls, Modal } from '@/components/ui/Modal'
import { SearchSelect } from '@/components/ui/SearchSelect'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import type { ProductRow } from '../products/api'
import { useBranchChoice } from '../shared/branch'
import { Select } from '@/components/ui/Select'
import { formatPacking } from '@/lib/packing'

type Form = { productId: string; batchNumber: string; expiryDate: string; operation: 'add' | 'subtract' | 'set'; quantity: string; purchasePrice: string; sellingPrice: string; reason: string }
const EMPTY: Form = { productId: '', batchNumber: '', expiryDate: '', operation: 'add', quantity: '0', purchasePrice: '', sellingPrice: '', reason: '' }

/** Adjust Stock: add, subtract or set the quantity of one batch. Same fields and rules as the web app; works offline (queued, replay-safe via clientOpId). */
export function AdjustStockDialog({ defaultBranchId, onClose }: { defaultBranchId: string | null; onClose: () => void }) {
  const { record } = useAuth()
  const bc = useBranchChoice()
  const main = (record?.branches ?? []).find((b) => b.isMain && b.isActive) ?? bc.active[0]
  const [picked, setPicked] = useState(defaultBranchId ?? '')
  const branchId = bc.lockedBranchId ?? (picked || main?.id || '')
  const products = useApiQuery<ProductRow[]>('/products', undefined, { branch: branchId || null })
  const [f, setF] = useState<Form>(EMPTY)
  const [attempted, setAttempted] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const opId = useRef(uuidv7()) // one id per adjustment: a double tap or a retry cannot apply it twice
  const set = (patch: Partial<Form>) => setF((p) => ({ ...p, ...patch }))

  const errors: Partial<Record<keyof Form | 'branch', string>> = {}
  if (!branchId) errors.branch = 'Select a branch'
  if (!f.productId) errors.productId = 'Product is required'
  if (!f.batchNumber.trim()) errors.batchNumber = 'Required'
  if (!f.expiryDate) errors.expiryDate = 'Required'
  if (!(Number(f.quantity) >= 1)) errors.quantity = 'Must be at least 1'
  const e = (k: keyof typeof errors) => attempted && errors[k]

  const save = async () => {
    setAttempted(true)
    if (Object.keys(errors).length > 0) return
    setSaving(true)
    setError(null)
    try {
      await performWrite({
        label: `Adjust stock · ${(products.data ?? []).find((p) => p.id === f.productId)?.name ?? ''} (${f.operation} ${f.quantity})`,
        type: 'inventory.adjust', entity: 'inventory', clientId: opId.current, replaySafe: true,
        request: {
          method: 'POST', path: '/inventory/adjustments',
          body: {
            productId: f.productId, branchId, batchNumber: f.batchNumber.trim(), expiryDate: f.expiryDate, operation: f.operation, quantity: Number(f.quantity),
            purchasePrice: f.purchasePrice !== '' ? Number(f.purchasePrice) : undefined, sellingPrice: f.sellingPrice !== '' ? Number(f.sellingPrice) : undefined, reason: f.reason.trim() || undefined, clientOpId: opId.current,
          },
        },
      })
      invalidateApi()
      onClose()
    } catch (x) {
      setError(x instanceof ApiError ? x.message : (x as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal title="Adjust Stock" onClose={onClose} footer={<><button className={btn} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={saving} onClick={() => void save()}>{saving ? 'Saving...' : 'Save'}</button></>}>
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      <label className="block text-sm">Branch *
        {bc.lockedBranchId ? <input className={inputCls} readOnly disabled value={(record?.branches ?? []).find((b) => b.id === branchId)?.name ?? ''} /> : (
          <Select className={inputCls} aria-label="Branch" value={branchId} onChange={(ev) => { setPicked(ev.target.value); set({ productId: '' }) }}>
            <option value="">Select branch</option>
            {bc.active.map((b) => <option key={b.id} value={b.id}>{b.isMain ? `${b.name} (Main)` : b.name}</option>)}
          </Select>
        )}
        {e('branch') && <span className="text-xs text-red-600">{errors.branch}</span>}
      </label>
      <div className="text-sm">Product
        <SearchSelect label="Product" value={f.productId} options={(products.data ?? []).map((p) => ({ value: p.id, label: p.name, hint: formatPacking(p.packing) }))} onChange={(v) => set({ productId: v })} emptyLabel="Select product" disabled={!branchId} />
        {e('productId') && <p className="text-xs text-red-600">{errors.productId}</p>}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-sm">Batch number
          <input className={inputCls} value={f.batchNumber} onChange={(ev) => set({ batchNumber: ev.target.value })} aria-invalid={!!e('batchNumber')} />
          {e('batchNumber') && <span className="text-xs text-red-600">{errors.batchNumber}</span>}
        </label>
        <label className="block text-sm">Expiry date
          <input className={inputCls} type="date" value={f.expiryDate} onChange={(ev) => set({ expiryDate: ev.target.value })} aria-invalid={!!e('expiryDate')} />
          {e('expiryDate') && <span className="text-xs text-red-600">{errors.expiryDate}</span>}
        </label>
        <label className="block text-sm">Operation
          <Select className={inputCls} value={f.operation} onChange={(ev) => set({ operation: ev.target.value as Form['operation'] })}>
            <option value="add">Add</option><option value="subtract">Subtract</option><option value="set">Set to</option>
          </Select>
        </label>
        <label className="block text-sm">Quantity
          <input className={inputCls} type="number" inputMode="numeric" min={1} value={f.quantity} onChange={(ev) => set({ quantity: ev.target.value })} aria-invalid={!!e('quantity')} />
          {e('quantity') && <span className="text-xs text-red-600">{errors.quantity}</span>}
        </label>
        <label className="block text-sm">Purchase price
          <input className={inputCls} type="number" inputMode="decimal" step="0.01" placeholder="Optional" value={f.purchasePrice} onChange={(ev) => set({ purchasePrice: ev.target.value })} />
        </label>
        <label className="block text-sm">Sale price
          <input className={inputCls} type="number" inputMode="decimal" step="0.01" placeholder="Optional" value={f.sellingPrice} onChange={(ev) => set({ sellingPrice: ev.target.value })} />
        </label>
      </div>
      <label className="block text-sm">Reason
        <input className={inputCls} placeholder="Optional — e.g. stock count correction" value={f.reason} onChange={(ev) => set({ reason: ev.target.value })} />
      </label>
    </Modal>
  )
}
