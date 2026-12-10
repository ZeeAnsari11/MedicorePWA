import { describe, expect, it } from 'vitest'
import { barcodeProblem } from './BarcodeDialog'
import { createProductBody, updateProductBody, validateProduct, type ProductRow, type ProductValues } from './api'

const ok: ProductValues = {
  branchId: 'b1', name: 'Panadol', genericName: 'Paracetamol', manufacturerId: 'm1', vendorId: 'v1', categoryId: '', barcode: ' 12345 ',
  unit: 'Strip', packing: '', description: '', cp: '10', tp: '12', rp: '15', minStockLevel: '5',
}
const rule = { creating: true, needVendor: true, priceLocked: false }

describe('product form rules (same as the web app)', () => {
  it('accepts a valid product', () => expect(validateProduct(ok, rule)).toEqual({}))
  it('requires branch, name, generic name, manufacturer, vendor (create), unit', () => {
    const e = validateProduct({ ...ok, branchId: '', name: ' ', genericName: '', manufacturerId: '', vendorId: '', unit: '' }, rule)
    expect(Object.keys(e).sort()).toEqual(['branchId', 'genericName', 'manufacturerId', 'name', 'unit', 'vendorId'])
    expect(validateProduct({ ...ok, vendorId: '' }, { ...rule, needVendor: false })).toEqual({})
    expect(validateProduct({ ...ok, branchId: '', vendorId: '' }, { creating: false, needVendor: false, priceLocked: false })).toEqual({})
  })
  it('prices: CP and TP required, ≥ 0, TP ≥ CP, RP optional but ≥ TP', () => {
    expect(validateProduct({ ...ok, cp: '', tp: '' }, rule)).toMatchObject({ cp: 'Required', tp: 'Required' })
    expect(validateProduct({ ...ok, cp: '-1' }, rule).cp).toBe('Must be ≥ 0')
    expect(validateProduct({ ...ok, cp: '20', tp: '12' }, rule).tp).toBe('Must be ≥ CP (20)')
    expect(validateProduct({ ...ok, rp: '11' }, rule).rp).toBe('Must be ≥ TP (12)')
    expect(validateProduct({ ...ok, rp: '' }, rule)).toEqual({})
    expect(validateProduct({ ...ok, cp: '12', tp: '12', rp: '12' }, rule)).toEqual({}) // equal is fine
  })
  it('price rules are skipped when prices are locked (no edit-prices permission)', () => {
    expect(validateProduct({ ...ok, cp: '', tp: '', rp: '1' }, { ...rule, creating: false, priceLocked: true })).toEqual({})
  })
})

describe('product request bodies', () => {
  it('create sends numbers, trimmed text, and leaves empty optionals out', () => {
    expect(createProductBody(ok)).toEqual({
      branchId: 'b1', name: 'Panadol', genericName: 'Paracetamol', manufacturerId: 'm1', barcode: '12345', unit: 'Strip', packing: undefined,
      tp: 12, cp: 10, rp: 15, minStockLevel: 5,
    })
    const b = createProductBody({ ...ok, categoryId: 'c1', rp: '', minStockLevel: '', barcode: '  ' })
    expect(b).toMatchObject({ categoryId: 'c1', rp: undefined, minStockLevel: undefined, barcode: undefined })
  })
  const p: ProductRow = { id: 'p1', name: 'Panadol', genericName: 'Paracetamol', manufacturerId: 'm1', unit: 'Strip', tp: 12, cp: 10, rp: 15, status: 'ACTIVE', barcode: '12345', minStockLevel: 5 }
  it('edit sends only what changed', () => {
    expect(updateProductBody({ ...ok, barcode: '12345' }, p, false)).toEqual({})
    expect(updateProductBody({ ...ok, barcode: '12345', name: 'Panadol Extra', tp: '13' }, p, false)).toEqual({ name: 'Panadol Extra', tp: 13 })
  })
  it('edit never sends prices without the edit-prices permission', () => {
    expect(updateProductBody({ ...ok, barcode: '12345', name: 'X1', tp: '99', cp: '50', rp: '100' }, p, true)).toEqual({ name: 'X1' })
  })
  it('clearing the category sends an empty id (the API turns it into "no category")', () => {
    expect(updateProductBody({ ...ok, barcode: '12345', categoryId: '' }, { ...p, categoryId: 'c1' }, false)).toEqual({ categoryId: '' })
  })
})

describe('barcode labels', () => {
  it('needs a barcode; EAN-13 needs 12–13 digits; CODE128 takes anything', () => {
    expect(barcodeProblem('CODE128', '')).toMatch(/no barcode/)
    expect(barcodeProblem('CODE128', 'AB-12')).toBeNull()
    expect(barcodeProblem('EAN13', 'AB-12')).toMatch(/12 or 13 digit numeric barcode/)
    expect(barcodeProblem('EAN13', '123456789012')).toBeNull()
    expect(barcodeProblem('EAN13', '1234567890123')).toBeNull()
    expect(barcodeProblem('EAN13', '12345')).toMatch(/12 or 13 digit numeric barcode/)
  })
})
