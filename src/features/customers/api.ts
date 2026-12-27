/** Response shapes of the existing endpoints (packages/shared-types `Customer`, `Branch`, location types). */
export type CustomerRow = {
  /** The branch's walk-in customer: always pays in full. */
  isWalkIn?: boolean
  /** Inactive customers are kept but marked as such (the web's Activate / Deactivate). */
  isActive?: boolean
  id: string
  tenantId?: string
  branchId?: string
  name: string
  phone?: string
  address?: string
  code?: string
  territory?: string
  city?: string
  isDealer?: boolean
  ntn?: string
  licenseNumber?: string
  licenseExpiry?: string
  showOutstandingOnInvoice?: boolean
  /** Remarks, notes and pharmacist stamp on this customer's invoices (on unless switched off). */
  showRemarksOnInvoice?: boolean
  customerNumber?: string
  totalDue?: number
  totalSold?: number
  totalReceived?: number
  outstandingBalance?: number
}
export type BranchRow = { id: string; name: string; code: string; isMain?: boolean; isActive: boolean; showPreviousBalance?: boolean; showInvoiceRemarks?: boolean }
export type CityRow = { id: string; name: string; isActive: boolean; branchId?: string }
export type TerritoryRow = { id: string; name: string; cityId: string; isActive: boolean; branchId?: string }

/** Create body of POST /customers (CreateCustomerDto). `clientOpId` makes a replay return the same customer. */
export type CustomerCreateBody = {
  name: string
  branchId: string
  phone?: string
  address: string
  code?: string
  territory: string
  city: string
  isDealer: boolean
  ntn?: string
  licenseNumber?: string
  licenseExpiry?: string
  showOutstandingOnInvoice?: boolean
  /** Only sent when the box was touched; otherwise the server uses the branch's switch. */
  showRemarksOnInvoice?: boolean
  clientOpId: string
}
export type CustomerForm = Omit<CustomerCreateBody, 'clientOpId' | 'branchId'> & { branchId: string }

/** Web app rules (customers page): name ≥2, address/city/territory required and non-blank, branch required on create. */
export function validateCustomer(v: CustomerForm, creating: boolean): Record<string, string> {
  const e: Record<string, string> = {}
  if (v.name.trim().length < 2) e.name = 'Name must be at least 2 characters'
  if (!v.address.trim()) e.address = 'Address is required'
  if (!v.city.trim()) e.city = 'City is required'
  if (!v.territory.trim()) e.territory = 'Territory is required'
  if (creating && !v.branchId) e.branchId = 'Branch is required'
  return e
}

/** Only the fields that changed (the web app also sends a partial PATCH). */
export function changedFields(before: CustomerRow, after: CustomerForm): Partial<CustomerForm> {
  const out: Record<string, unknown> = {}
  for (const k of ['name', 'phone', 'address', 'code', 'ntn', 'licenseNumber', 'licenseExpiry', 'territory', 'city', 'isDealer', 'showOutstandingOnInvoice', 'showRemarksOnInvoice'] as const) {
    if ((k === 'showOutstandingOnInvoice' || k === 'showRemarksOnInvoice') && after[k] === undefined) continue // untouched: keeps what the customer has
    const a = (before[k] ?? (k === 'isDealer' || k === 'showOutstandingOnInvoice' ? false : k === 'showRemarksOnInvoice' ? true : '')) as unknown
    const b = after[k] as unknown
    if (typeof a === 'string' || typeof b === 'string' ? String(a ?? '').trim() !== String(b ?? '').trim() : a !== b) {
      // An emptied licence date is sent as "clear", like the web form.
      out[k] = k === 'licenseExpiry' && !String(b ?? '').trim() ? null : typeof b === 'string' ? b.trim() : b
    }
  }
  return out as Partial<CustomerForm>
}
