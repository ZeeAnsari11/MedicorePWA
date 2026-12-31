/** The web app's success toast for a finished write (same words), or undefined when the web shows none. */
type Spec = { type: string; request: { method: string; path: string; body?: unknown } }
type Data = Record<string, unknown> | undefined

const NOUN: Record<string, string> = { branch: 'Branch', vendor: 'Vendor', manufacturer: 'Manufacturer', customer: 'Customer', customers: 'Customer' }
const FIXED: Record<string, string> = {
  'roles.create': 'Role created successfully', 'roles.update': 'Role updated successfully', 'roles.delete': 'Role deleted successfully',
  'users.create': 'User created successfully', 'users.update': 'User updated successfully',
  'products.post': 'Product created successfully', 'products.patch': 'Product updated successfully', 'products.status': 'Product status updated',
  'categories.post': 'Category created successfully', 'manufacturers.post': 'Manufacturer created successfully', 'vendors.post': 'Vendor created successfully',
  'vendor-products.post': 'Vendor pricing added', 'vendor-products.patch': 'Vendor pricing updated', 'vendor-products.delete': 'Vendor pricing removed',
  'expenses.create': 'Expense recorded', 'expense-categories.update': 'Category updated', 'expense-categories.delete': 'Category deleted',
  'assets.create': 'Asset added', 'assets.dispose': 'Asset disposed', 'journal-entries.create': 'Journal entry posted', 'journal-entries.update': 'Receipt updated',
  'inventory.adjust': 'Stock adjusted successfully', 'lenders.create': 'Lender created', 'lenders.pay': 'Payment recorded', 'loans.create': 'Loan recorded',
  'payments.create': 'Payment recorded', 'payments.void': 'Payment voided', 'purchases.payment': 'Payment recorded', 'sales.payment': 'Payment recorded',
  'orders.prices': 'Prices updated', 'returns.sale': 'Sale return recorded', 'returns.purchase': 'Purchase return recorded',
  'locations.city': 'City created', 'locations.territory': 'Territory created',
  'customer.create': 'Customer created successfully', 'customers.create': 'Customer created successfully',
  'customer.update': 'Customer updated successfully', 'customers.update': 'Customer updated successfully',
  'customer.delete': 'Customer deleted successfully', 'customers.delete': 'Customer deleted successfully',
}

export function successMessage(spec: Spec, data: Data): string | undefined {
  const { type, request } = spec
  const body = (request.body ?? {}) as Record<string, unknown>
  const [head, tail] = type.split('.')
  // Catalog pages: <noun>.post / .patch / .delete; a PATCH on /status is the activate switch.
  if (NOUN[head] && ['post', 'patch', 'delete'].includes(tail)) {
    if (request.path.endsWith('/status')) return `${NOUN[head]} ${body.isActive ? 'activated' : 'deactivated'}`
    return `${NOUN[head]} ${tail === 'post' ? 'created' : tail === 'patch' ? 'updated' : 'deleted'} successfully`
  }
  if (type === 'roles.status') return `Role ${body.isActive ? 'activated' : 'deactivated'}`
  if (type === 'users.status') return `User ${String(body.status ?? '').toLowerCase()}`
  if (type === 'expense-categories.create') return `${data?.parentId ? 'Sub-category' : 'Category'} "${String(data?.name ?? body.name ?? '')}" created`
  if (type === 'purchases.create' && data?.purchaseNumber) return `Purchase ${String(data.purchaseNumber)} received`
  if (type === 'purchases.update' && data?.purchaseNumber) return `Purchase ${String(data.purchaseNumber)} updated`
  if (type === 'sales.update' && data?.invoiceNumber) return `Invoice ${String(data.invoiceNumber)} updated`
  if (type === 'sales.booker' && data?.invoiceNumber) return `Invoice ${String(data.invoiceNumber)} now belongs to ${String(data.orderBookerName ?? '')}`
  if (type === 'delivery-challans.create' && data?.challanNumber) return `Delivery challan ${String(data.challanNumber)} created`
  if (type === 'challans.cancel' && data?.challanNumber) return `Delivery challan ${String(data.challanNumber)} cancelled, stock put back`
  if (type === 'locations.post') return request.path.includes('territor') ? 'Territory created' : 'City created'
  if (type === 'orders.confirm' || type === 'orders.reject') {
    const n = Number(data?.processed ?? 0)
    return `${n} ${n === 1 ? 'order' : 'orders'} ${type === 'orders.confirm' ? 'confirmed' : 'rejected'}`
  }
  return FIXED[type]
}
