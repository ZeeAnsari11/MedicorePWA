export type ProductRow = {
  id: string
  name: string
  genericName?: string
  manufacturerId: string
  manufacturer?: { id: string; name: string }
  categoryId?: string
  category?: { id: string; name: string }
  barcode?: string
  unit: string
  packing?: string
  description?: string
  tp: number
  cp: number
  rp?: number
  status: 'ACTIVE' | 'DISCONTINUED'
  minStockLevel?: number
  branchId?: string
}
export type ProductVendorSummary = { productId: string; vendors: { vendorId: string; company: string; purchasePrice: number }[] }
export type VendorProductRow = {
  id: string
  vendorId: string
  vendor?: { id: string; company: string }
  productId: string
  product?: { id: string; name: string }
  vendorSku?: string
  purchasePrice: number
  isPreferred: boolean
  isActive: boolean
}
export type ManufacturerRow = { id: string; name: string; branchId?: string; isActive?: boolean }
export type CategoryRow = { id: string; name: string; isActive?: boolean }

export type ProductValues = {
  branchId: string; name: string; genericName: string; manufacturerId: string; vendorId: string; categoryId: string
  barcode: string; unit: string; packing: string; description: string; cp: string; tp: string; rp: string; minStockLevel: string
}

const num = (s: string) => (s.trim() === '' ? NaN : Number(s))

/**
 * Product form rules of the web app (product-form.tsx): required fields, prices ≥ 0, TP ≥ CP, RP ≥ TP (RP optional).
 * `creating` adds the branch/vendor requirements; `priceLocked` (edit without products:edit_prices) skips price checks.
 */
export function validateProduct(v: ProductValues, o: { creating: boolean; needVendor: boolean; priceLocked: boolean }): Record<string, string> {
  const e: Record<string, string> = {}
  if (o.creating && !v.branchId) e.branchId = 'Branch is required'
  if (!v.name.trim()) e.name = 'Name is required'
  if (!v.genericName.trim()) e.genericName = 'Generic name is required'
  if (!v.manufacturerId) e.manufacturerId = 'Manufacturer is required'
  if (o.creating && o.needVendor && !v.vendorId) e.vendorId = 'Vendor is required'
  if (!v.unit.trim()) e.unit = 'Unit is required'
  if (!o.priceLocked) {
    const cp = num(v.cp), tp = num(v.tp), rp = num(v.rp)
    if (Number.isNaN(cp)) e.cp = 'Required'
    else if (cp < 0) e.cp = 'Must be ≥ 0'
    if (Number.isNaN(tp)) e.tp = 'Required'
    else if (tp < 0) e.tp = 'Must be ≥ 0'
    else if (!Number.isNaN(cp) && tp < cp) e.tp = `Must be ≥ CP (${cp})`
    if (!Number.isNaN(rp)) {
      if (rp < 0) e.rp = 'Must be ≥ 0'
      else if (!Number.isNaN(tp) && rp < tp) e.rp = `Must be ≥ TP (${tp})`
    }
  }
  return e
}

/** Body of POST /products. */
export function createProductBody(v: ProductValues) {
  const rp = num(v.rp)
  const min = num(v.minStockLevel)
  return {
    branchId: v.branchId,
    name: v.name.trim(),
    genericName: v.genericName.trim(),
    manufacturerId: v.manufacturerId,
    ...(v.categoryId ? { categoryId: v.categoryId } : {}),
    barcode: v.barcode.trim() || undefined,
    unit: v.unit.trim(),
    packing: v.packing.trim() || undefined,
    description: v.description.trim() || undefined,
    tp: Number(v.tp),
    cp: Number(v.cp),
    rp: Number.isNaN(rp) ? undefined : rp,
    minStockLevel: Number.isNaN(min) ? undefined : min,
  }
}

/** Body of PATCH /products/:id: only what changed; price fields are left out when the user may not edit prices. */
export function updateProductBody(v: ProductValues, p: ProductRow, priceLocked: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const s = (a: unknown, b: string, key: string, val: unknown = b.trim()) => { if (String(a ?? '') !== b.trim()) out[key] = val }
  s(p.name, v.name, 'name')
  s(p.genericName, v.genericName, 'genericName')
  if (v.manufacturerId !== p.manufacturerId) out.manufacturerId = v.manufacturerId
  if ((v.categoryId || '') !== (p.categoryId ?? '')) out.categoryId = v.categoryId
  s(p.barcode, v.barcode, 'barcode')
  s(p.unit, v.unit, 'unit')
  s(p.packing, v.packing, 'packing')
  s(p.description, v.description, 'description')
  if (!priceLocked) {
    if (Number(v.tp) !== p.tp) out.tp = Number(v.tp)
    if (Number(v.cp) !== p.cp) out.cp = Number(v.cp)
    const rp = num(v.rp)
    if (!Number.isNaN(rp) && rp !== p.rp) out.rp = rp
  }
  const min = num(v.minStockLevel)
  if (!Number.isNaN(min) && min !== p.minStockLevel) out.minStockLevel = min
  return out
}
