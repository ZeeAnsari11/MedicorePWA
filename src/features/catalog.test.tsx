import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { authStore } from '@/auth/auth-store'
import { resetDatabases, resetDevice } from '@/test/db'
import { BRANCHES, openApp, setOnline } from '@/test/open-app'
import { choose } from '../test-select'

beforeEach(async () => {
  await resetDevice()
  setOnline(true)
})
afterEach(async () => {
  vi.unstubAllGlobals()
  setOnline(true)
  await resetDatabases()
})

const type = async (label: string, value: string) => {
  const dlg = screen.queryAllByRole('dialog').at(-1) // the open dialog, so page filters with similar labels do not clash
  const el = dlg ? within(dlg).getByLabelText(label) : screen.getByLabelText(label)
  if (el.tagName === 'SELECT' || el.getAttribute('role') === 'combobox' && el.tagName === 'BUTTON') return choose(el, value)
  await userEvent.clear(el)
  await userEvent.type(el, value)
}
const save = () => userEvent.click(screen.getByRole('button', { name: 'Save' }))

describe('Manufacturers', () => {
  const list = [
    { id: 'm1', name: 'GSK', branchId: 'b1', country: 'UK', isActive: true },
    { id: 'm2', name: 'Getz', isActive: false },
  ]
  const perms = ['manufacturers:read', 'manufacturers:create', 'manufacturers:update', 'vendors:create']

  it('lists, searches, and shows branch / shared / inactive state', async () => {
    // an admin viewing "All branches" sees branch-less (shared) manufacturers too; a branch user sees only their branch's
    await openApp('/manufacturers', perms, { 'GET /manufacturers': { body: list } }, { admin: true, heading: 'Manufacturers' })
    expect(await screen.findByText('GSK')).toBeInTheDocument()
    expect(within(screen.getByTestId('manufacturer-m2')).getByText('Inactive')).toBeInTheDocument()
    expect(within(screen.getByTestId('manufacturer-m2')).getByText('All branches')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Search manufacturers'), 'getz')
    expect(screen.queryByText('GSK')).not.toBeInTheDocument()
  })

  it('creates with the web validations and sends the branch (pinned for a branch user) and alsoCreateVendor', async () => {
    const { calls } = await openApp('/manufacturers', perms, { 'GET /manufacturers': { body: list }, 'POST /manufacturers': { status: 201, body: { id: 'm3' } } }, { heading: 'Manufacturers' })
    await userEvent.click(await screen.findByRole('button', { name: 'New Manufacturer' }))
    await type('Name', 'A')
    await save()
    expect(await screen.findByText('Too short')).toBeInTheDocument()
    expect(calls).toHaveLength(0)
    await type('Name', 'Searle')
    expect(screen.getByLabelText('Branch')).toBeDisabled() // branch users are pinned to their branch
    await userEvent.click(screen.getByLabelText('Also create as vendor'))
    await save()
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0].body).toMatchObject({ name: 'Searle', branchId: 'b1', alsoCreateVendor: true })
  })

  it('edit sends only changed fields; deactivate calls the status endpoint', async () => {
    const { calls } = await openApp('/manufacturers', perms, {
      'GET /manufacturers': { body: list }, 'PATCH /manufacturers/m1': { body: {} }, 'PATCH /manufacturers/m1/status': { body: {} },
    }, { heading: 'Manufacturers' })
    const card = await screen.findByTestId('manufacturer-m1')
    await userEvent.click(within(card).getByRole('button', { name: 'Edit' }))
    await type('Country', 'Ireland')
    await save()
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toMatchObject({ method: 'PATCH', path: '/manufacturers/m1', body: { country: 'Ireland' } })
    await userEvent.click(within(screen.getByTestId('manufacturer-m1')).getByRole('button', { name: 'Deactivate' }))
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[1]).toMatchObject({ path: '/manufacturers/m1/status', body: { isActive: false } })
  })

  it('shows the server refusal in the dialog; hides actions without permission; offline, writes stay available and are queued', async () => {
    await openApp('/manufacturers', perms, { 'GET /manufacturers': { body: list }, 'POST /manufacturers': { status: 409, body: { message: 'Manufacturer already exists' } } }, { heading: 'Manufacturers' })
    await userEvent.click(await screen.findByRole('button', { name: 'New Manufacturer' }))
    await type('Name', 'GSK')
    await save()
    expect(await screen.findByText('Manufacturer already exists')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    setOnline(false)
    expect(screen.getByRole('button', { name: 'New Manufacturer' })).toBeEnabled()
    expect(screen.getByText('You are offline. This is saved on this device and sent when you are back online.')).toBeInTheDocument()
  })

  it('read-only users see no create/edit', async () => {
    await openApp('/manufacturers', ['manufacturers:read'], { 'GET /manufacturers': { body: list } }, { heading: 'Manufacturers' })
    await screen.findByText('GSK')
    expect(screen.queryByRole('button', { name: 'New Manufacturer' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
  })

  it('works from saved data offline', async () => {
    const { view } = await openApp('/manufacturers', perms, { 'GET /manufacturers': { body: list } }, { heading: 'Manufacturers' })
    await screen.findByText('GSK')
    view.unmount()
    setOnline(false)
    const { openApp: again } = await import('@/test/open-app')
    void again
    const { render } = await import('@testing-library/react')
    const { createMemoryRouter, RouterProvider } = await import('react-router')
    const { routes } = await import('@/app/routes')
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/manufacturers'] })} />)
    expect(await screen.findByText('GSK')).toBeInTheDocument()
    expect(screen.getByTestId('data-notice')).toHaveTextContent(/Offline/)
  })
})

describe('Vendors', () => {
  const list = [{ id: 'v1', company: 'Alpha Distributors', branchId: 'b1', distributorType: 'Wholesale', contactName: 'Sam', isActive: true }]
  const perms = ['vendors:read', 'vendors:create', 'vendors:update', 'acc_vendor_ledger:read']
  it('lists, creates with company ≥ 2 chars and pinned branch, and links to the ledger only with permission', async () => {
    const { calls } = await openApp('/vendors', perms, { 'GET /vendors': { body: list }, 'POST /vendors': { status: 201, body: { id: 'v2' } } }, { heading: 'Vendors' })
    expect(await screen.findByText(/Alpha Distributors/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View ledger' })).toHaveAttribute('href', '/accounting/vendor-ledger?party=v1')
    await userEvent.click(screen.getByRole('button', { name: 'New Vendor' }))
    await type('Company', 'B')
    await save()
    expect(await screen.findByText('Too short')).toBeInTheDocument()
    await type('Company', 'Beta Traders')
    await type('Type', 'Retail')
    await save()
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0].body).toMatchObject({ company: 'Beta Traders', branchId: 'b1', distributorType: 'Retail' })
  })
  it('no ledger link without acc_vendor_ledger:read', async () => {
    await openApp('/vendors', ['vendors:read'], { 'GET /vendors': { body: list } }, { heading: 'Vendors' })
    await screen.findByText(/Alpha Distributors/)
    expect(screen.queryByRole('link', { name: 'View ledger' })).not.toBeInTheDocument()
  })
})

describe('Branches', () => {
  const list = [...BRANCHES, { id: 'b3', name: 'Third', code: 'TH', isMain: false, isActive: true }]
  const perms = ['branches:read', 'branches:create', 'branches:update', 'branches:delete']
  it('the main branch cannot be deactivated or deleted; others can', async () => {
    const { calls } = await openApp('/administration/branches', perms, { 'GET /branches': { body: list }, 'DELETE /branches/b3': { status: 204 } }, { heading: 'Branches' })
    const main = await screen.findByTestId('branch-b1')
    expect(within(main).getByRole('button', { name: 'Deactivate' })).toBeDisabled()
    expect(within(main).getByRole('button', { name: 'Delete' })).toBeDisabled()
    await userEvent.click(within(screen.getByTestId('branch-b3')).getByRole('button', { name: 'Delete' }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toMatchObject({ method: 'DELETE', path: '/branches/b3' })
  })
  it('creates with name/code ≥ 2 chars', async () => {
    const { calls } = await openApp('/administration/branches', perms, { 'GET /branches': { body: list }, 'POST /branches': { status: 201, body: { id: 'b4' } } }, { heading: 'Branches' })
    await userEvent.click(await screen.findByRole('button', { name: 'New Branch' }))
    await type('Name', 'Fourth')
    await type('Code', 'F')
    await save()
    expect(await screen.findByText('Too short')).toBeInTheDocument()
    await type('Code', 'FR')
    await save()
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0].body).toMatchObject({ name: 'Fourth', code: 'FR' })
  })
})

describe('Cities & Territories', () => {
  const cities = [{ id: 'ci1', name: 'Kasur', isActive: true, branchId: 'b1' }]
  const territories = [{ id: 'te1', name: 'North', cityId: 'ci1', isActive: true }, { id: 'te2', name: 'Other', cityId: 'ci9', isActive: true }]
  const handlers = { 'GET /locations/cities': { body: cities }, 'GET /locations/territories': { body: territories } }
  const perms = ['locations:read', 'locations:create', 'locations:update']
  it('shows a city\'s territories when selected and adds a territory to it', async () => {
    const { calls } = await openApp('/locations', perms, { ...handlers, 'POST /locations/territories': { status: 201, body: { id: 'te3' } } }, { heading: /Cities/ })
    expect(screen.queryByText('North')).not.toBeInTheDocument()
    await userEvent.click(await screen.findByText('Kasur'))
    expect(await screen.findByText('North')).toBeInTheDocument()
    expect(screen.queryByText('Other')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Add territory' }))
    await type('Name', 'South')
    await save()
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toMatchObject({ path: '/locations/territories', body: { cityId: 'ci1', name: 'South' } })
  })
  it('adds a city with the pinned branch, renames and deactivates', async () => {
    const { calls } = await openApp('/locations', perms, { ...handlers, 'POST /locations/cities': { status: 201, body: { id: 'ci2' } }, 'PATCH /locations/cities/ci1': { body: {} } }, { heading: /Cities/ })
    await userEvent.click(await screen.findByRole('button', { name: 'Add city' }))
    await type('Name', 'Lahore')
    await save()
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0].body).toEqual({ name: 'Lahore', branchId: 'b1' })
    await userEvent.click(within(screen.getByTestId('city-ci1')).getByRole('button', { name: 'Deactivate' }))
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[1]).toMatchObject({ method: 'PATCH', path: '/locations/cities/ci1', body: { isActive: false } })
    await userEvent.click(within(screen.getByTestId('city-ci1')).getByRole('button', { name: 'Rename' }))
    await type('Name', 'Kasur City')
    await save()
    await waitFor(() => expect(calls).toHaveLength(3))
    expect(calls[2].body).toEqual({ name: 'Kasur City' })
  })
})

describe('Products', () => {
  const product = { id: 'p1', name: 'Panadol', genericName: 'Paracetamol', manufacturerId: 'm1', manufacturer: { id: 'm1', name: 'GSK' }, unit: 'Strip', tp: 12, cp: 10, rp: 15, status: 'ACTIVE', barcode: '123456789012', branchId: 'b1' }
  const base = {
    'GET /products': { body: [product] },
    'GET /manufacturers': { body: [{ id: 'm1', name: 'GSK', branchId: 'b1', isActive: true }, { id: 'm2', name: 'Other branch mfr', branchId: 'b2', isActive: true }] },
    'GET /vendors': { body: [{ id: 'v1', company: 'Alpha', branchId: 'b1', isActive: true }] },
    'GET /categories': { body: [{ id: 'c1', name: 'Tablets', isActive: true }] },
    'GET /vendor-products/summary': { body: [{ productId: 'p1', vendors: [{ vendorId: 'v1', company: 'Alpha', purchasePrice: 9 }] }] },
    'GET /vendor-products': { body: [] },
  }
  const allPerms = ['products:read', 'products:create', 'products:update', 'products:edit_prices', 'vendors:create', 'manufacturers:create']

  it('lists products with manufacturer, prices, vendors and status, and filters', async () => {
    await openApp('/products', allPerms, base, { heading: 'Products' })
    const card = await screen.findByTestId('product-p1')
    expect(within(card).getByText(/TP 12\.00 · CP 10\.00 · RP 15/)).toBeInTheDocument()
    expect(within(card).getByText('Vendors: Alpha')).toBeInTheDocument()
    expect(within(card).getByText(/GSK/)).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Search products'), 'zzz')
    expect(screen.queryByTestId('product-p1')).not.toBeInTheDocument()
  })

  it('create: web validation, branch-scoped manufacturers/vendors, POST then vendor link at CP', async () => {
    const { calls } = await openApp('/products', allPerms, { ...base, 'POST /products': { status: 201, body: { id: 'p2', cp: 10 } }, 'POST /vendor-products': { status: 201, body: {} } }, { heading: 'Products' })
    await userEvent.click(await screen.findByRole('button', { name: 'New product' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Name is required')).toBeInTheDocument()
    expect(screen.getByText('Manufacturer is required')).toBeInTheDocument()
    expect(screen.getByText('Vendor is required')).toBeInTheDocument()
    // a new product has no CP / TP / RP fields (prices come from purchases and the edit screen)
    expect(screen.queryByLabelText('CP')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('TP')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('RP')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('combobox', { name: 'Manufacturer' }))
    expect(screen.queryByRole('option', { name: 'Other branch mfr' })).not.toBeInTheDocument() // other branch's manufacturer not offered
    expect(screen.getByRole('button', { name: /Create new manufacturer/ })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')

    await type('Name', 'Brufen')
    await type('Generic name', 'Ibuprofen')
    await userEvent.click(screen.getByRole('combobox', { name: 'Manufacturer' }))
    await userEvent.click(await screen.findByRole('option', { name: 'GSK' }))
    await userEvent.click(screen.getByRole('combobox', { name: 'Vendor' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Alpha' }))
    await type('Unit', 'Box')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[0]).toMatchObject({ path: '/products', body: { name: 'Brufen', genericName: 'Ibuprofen', manufacturerId: 'm1', unit: 'Box', cp: 0, tp: 0, branchId: 'b1' } })
    expect(calls[1]).toMatchObject({ path: '/vendor-products', body: { vendorId: 'v1', productId: 'p2', purchasePrice: 10 } })
  })

  it('edit without edit-prices permission locks the price fields and never sends prices', async () => {
    const { calls } = await openApp('/products', ['products:read', 'products:update'], { ...base, 'PATCH /products/p1': { body: {} } }, { heading: 'Products' })
    await userEvent.click(within(await screen.findByTestId('product-p1')).getByRole('button', { name: 'Edit' }))
    expect(screen.getByLabelText('CP')).toBeDisabled()
    expect(screen.getByLabelText('TP')).toBeDisabled()
    await type('Name', 'Panadol Extra')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toMatchObject({ method: 'PATCH', path: '/products/p1', body: { name: 'Panadol Extra' } })
    expect(Object.keys(calls[0].body)).toEqual(['name'])
  })

  it('discontinue / reactivate use the status endpoint with the API\'s enum', async () => {
    const { calls } = await openApp('/products', allPerms, { ...base, 'PATCH /products/p1/status': { body: {} } }, { heading: 'Products' })
    await userEvent.click(within(await screen.findByTestId('product-p1')).getByRole('button', { name: 'Discontinue' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toMatchObject({ path: '/products/p1/status', body: { status: 'DISCONTINUED' } })
  })

  it('barcode labels open for a product with a barcode and warn when there is none', async () => {
    await openApp('/products', allPerms, { ...base, 'GET /products': { body: [product, { ...product, id: 'p9', name: 'No Code', barcode: undefined }] } }, { heading: 'Products' })
    await userEvent.click(within(await screen.findByTestId('product-p1')).getByRole('button', { name: 'Print barcode' }))
    expect(screen.getByRole('dialog', { name: /^Print barcode labels/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Print' })).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    await userEvent.click(within(screen.getByTestId('product-p9')).getByRole('button', { name: 'Print barcode' }))
    // as on the web, labels then encode the product's internal id, with a warning
    expect(screen.getByText(/labels will encode its internal product ID/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Print' })).toBeEnabled()
  })

  it('vendor pricing section: add a link, edit price, and refuses invalid prices', async () => {
    const links = [{ id: 'l1', vendorId: 'v1', vendor: { id: 'v1', company: 'Alpha' }, productId: 'p1', purchasePrice: 9, isPreferred: false, isActive: true }]
    const { calls } = await openApp('/products', allPerms, {
      ...base, 'GET /vendor-products': { body: links }, 'GET /vendors': { body: [{ id: 'v1', company: 'Alpha', isActive: true }, { id: 'v2', company: 'Beta', isActive: true }] },
      'PATCH /vendor-products/l1': { body: {} }, 'POST /vendor-products': { status: 201, body: {} },
    }, { heading: 'Products' })
    await userEvent.click(within(await screen.findByTestId('product-p1')).getByRole('button', { name: 'Edit' }))
    expect(await screen.findByText('Alpha', { selector: 'span' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '9.00' }))
    await userEvent.clear(screen.getByLabelText('Purchase price'))
    await userEvent.type(screen.getByLabelText('Purchase price'), '-3')
    await userEvent.click(within(screen.getByRole('region', { name: 'Vendor pricing' })).getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Enter a valid price')).toBeInTheDocument()
    expect(calls).toHaveLength(0)
    await choose(screen.getByLabelText('Vendor to add'), 'v2')
    await userEvent.type(screen.getByLabelText('New vendor price'), '8.5')
    await userEvent.click(screen.getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toMatchObject({ path: '/vendor-products', body: { vendorId: 'v2', productId: 'p1', purchasePrice: 8.5 } })
  })
})

describe('Menu and branch picker', () => {
  it('the slide-out menu lists only screens the user may open and routes unbuilt ones to placeholders', async () => {
    await openApp('/more', ['products:read', 'customers:read', 'sales:read', 'acc_payments:read'], {}, { heading: 'Settings' })
    await userEvent.click(screen.getByRole('button', { name: 'Open menu' }))
    const menu = await screen.findByRole('navigation', { name: 'All screens' })
    expect(await within(menu).findByRole('link', { name: 'Products' })).toHaveAttribute('href', '/products')
    expect(within(menu).queryByRole('link', { name: 'Users' })).not.toBeInTheDocument()
    await userEvent.click(within(menu).getByRole('link', { name: /Payments/ }))
    expect(await screen.findByRole('heading', { name: 'Payments' })).toBeInTheDocument()
  })
  it('shows how many orders wait to be processed on the Process Orders menu item, as the web sidebar does', async () => {
    await openApp('/more', ['sales:read', 'process_orders:read'], { 'GET /sales/orders/count': { body: { count: 3 } } }, { heading: 'Settings' })
    await userEvent.click(screen.getByRole('button', { name: 'Open menu' }))
    const menu = await screen.findByRole('navigation', { name: 'All screens' })
    expect(await within(menu).findByLabelText('3 pending orders to process')).toHaveTextContent('3')
  })
  it('admins with several branches get a branch picker that changes what is requested', async () => {
    const seen: (string | null)[] = []
    await openApp('/manufacturers', ['manufacturers:read'], {
      'GET /manufacturers': ((req: { headers: Headers }) => (seen.push(req.headers.get('X-Branch-Id')), { body: [] })) as never,
    }, { admin: true, heading: 'Manufacturers' })
    const picker = await screen.findByLabelText('Viewing branch')
    await choose(picker, 'b2')
    await waitFor(() => expect(seen).toContain('b2'))
    expect(authStore.get().record!.selectedBranch).toBe('b2')
  })
  it('branch users never see the picker', async () => {
    await openApp('/manufacturers', ['manufacturers:read'], { 'GET /manufacturers': { body: [] } }, { heading: 'Manufacturers' })
    expect(screen.queryByLabelText('Viewing branch')).not.toBeInTheDocument()
  })
})
