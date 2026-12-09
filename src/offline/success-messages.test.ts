import { describe, expect, it } from 'vitest'
import { successMessage } from './success-messages'

const spec = (type: string, method = 'POST', path = '/x', body?: unknown) => ({ type, request: { method, path, body } })

describe('success toasts (the web app wording)', () => {
  it('names created, updated and deleted records', () => {
    expect(successMessage(spec('customer.create'), undefined)).toBe('Customer created successfully')
    expect(successMessage(spec('branch.post'), undefined)).toBe('Branch created successfully')
    expect(successMessage(spec('vendor.patch', 'PATCH', '/vendors/1'), undefined)).toBe('Vendor updated successfully')
    expect(successMessage(spec('branch.delete', 'DELETE', '/branches/1'), undefined)).toBe('Branch deleted successfully')
    expect(successMessage(spec('expenses.create'), undefined)).toBe('Expense recorded')
  })
  it('an activate switch says activated or deactivated', () => {
    expect(successMessage(spec('manufacturer.patch', 'PATCH', '/manufacturers/1/status', { isActive: false }), undefined)).toBe('Manufacturer deactivated')
    expect(successMessage(spec('roles.status', 'PATCH', '/roles/1/status', { isActive: true }), undefined)).toBe('Role activated')
    expect(successMessage(spec('users.status', 'PATCH', '/users/1/status', { status: 'DISABLED' }), undefined)).toBe('User disabled')
  })
  it('uses what the server answered for numbered documents', () => {
    expect(successMessage(spec('purchases.create'), { purchaseNumber: 'PO-0007' })).toBe('Purchase PO-0007 received')
    expect(successMessage(spec('orders.confirm'), { processed: 1 })).toBe('1 order confirmed')
    expect(successMessage(spec('orders.reject'), { processed: 3 })).toBe('3 orders rejected')
  })
  it('says nothing where the web says nothing', () => {
    expect(successMessage(spec('sale.create'), undefined)).toBeUndefined()
  })
})
