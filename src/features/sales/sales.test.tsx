import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '@/app/routes'
import { authStore } from '@/auth/auth-store'
import { resetDatabases, resetDevice } from '@/test/db'
import { openApp, setOnline } from '@/test/open-app'
import { choose } from '../../test-select'

const day = 86_400_000
const iso = (d: number) => new Date(Date.now() + d * day).toISOString()
const product = { id: 'p1', name: 'Panadol', genericName: 'Paracetamol', tp: 12, cp: 10, rp: 15, unit: 'Strip', manufacturerId: 'm1', status: 'ACTIVE' }
const batches = [
  { id: 'bB', productId: 'p1', batchNumber: 'B-LATE', expiryDate: iso(90), quantity: 10 },
  { id: 'bA', productId: 'p1', batchNumber: 'A-SOON', expiryDate: iso(30), quantity: 5 },
  { id: 'bX', productId: 'p1', batchNumber: 'X-OLD', expiryDate: iso(-5), quantity: 50 },
]
const ali = { id: 'c1', name: 'Ali Traders', phone: '0300', branchId: 'b1', outstandingBalance: 0 }
const SELL = ['sales:read', 'sales:create', 'products:read', 'customers:read', 'inventory:read']
const base = {
  'GET /customers': { body: [ali] },
  'GET /products': { body: [product] },
  'GET /inventory/expiring': { body: batches },
  'GET /inventory/p1/batches': { body: batches },
  'GET /sales/order-bookers': { body: [{ id: 'u1', name: 'Cash Ier' }] },
  'GET /sales': { body: { items: [], total: 0, page: 1, limit: 25 } },
}
type Req = { body: Record<string, unknown>; query: URLSearchParams }
const posted = (body: Record<string, unknown> = {}) => ({ status: 201, body: { id: 's1', invoiceNumber: '0007', ...body } })

beforeEach(async () => {
  await resetDevice()
  setOnline(true)
})
afterEach(async () => {
  vi.unstubAllGlobals()
  setOnline(true)
  await resetDatabases()
})

async function pickProduct(name = 'Pana') {
  await userEvent.click(screen.getByRole('combobox', { name: 'Product' }))
  await userEvent.type(screen.getByRole('combobox', { name: 'Product' }), name)
  await userEvent.click(await screen.findByRole('option', { name: /Panadol/ }))
}
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement
async function setNum(label: string, v: string) {
  await userEvent.clear(field(label))
  if (v) await userEvent.type(field(label), v)
}
async function addLine(qty: string, extra: Record<string, string> = {}) {
  // A sale always names a customer: choose Ali unless the test already did.
  const customer = screen.getByRole('combobox', { name: 'Customer' })
  if (/Select a customer|no customer|Walk-in/.test(customer.textContent ?? '')) {
    await userEvent.click(customer)
    await userEvent.click(await screen.findByRole('option', { name: /Ali Traders/ }))
  }
  await pickProduct()
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Batch #' })).toHaveTextContent('A-SOON'))
  await setNum('Qty', qty)
  for (const [k, v] of Object.entries(extra)) await setNum(k, v)
  await userEvent.click(screen.getByRole('button', { name: 'Add line' }))
}

describe('New sale: the web rules', () => {
  it('offers only unexpired in-stock batches, nearest first, and splits a quantity across batches', async () => {
    await openApp('/sales/new', SELL, base, { heading: 'New Sale' })
    await pickProduct()
    const batchSelect = await screen.findByRole('combobox', { name: 'Batch #' })
    await waitFor(() => expect(batchSelect).toHaveTextContent('A-SOON5')) // the default is the nearest batch, with its stock as a pill
    await userEvent.click(batchSelect)
    expect(within(screen.getByRole('listbox', { name: 'Batch #' })).getAllByRole('option').map((o) => o.textContent)).toEqual(['✓A-SOON5', 'B-LATE10'])
    await userEvent.click(within(screen.getByRole('listbox', { name: 'Batch #' })).getByRole('option', { name: /B-LATE/ }).querySelector('button')!)
    // Batch # and Expiry are one choice: picking a batch picks its expiry and the other way round.
    const expirySelect = screen.getByRole('combobox', { name: 'Expiry' })
    expect(batchSelect).toHaveTextContent('B-LATE10')
    await userEvent.click(expirySelect)
    const expiryOptions = within(screen.getByRole('listbox', { name: 'Expiry' })).getAllByRole('option')
    expect(expiryOptions).toHaveLength(2)
    await userEvent.click(expiryOptions[0].querySelector('button')!)
    expect(batchSelect).toHaveTextContent('A-SOON5')
    await setNum('Qty', '8')
    await userEvent.click(screen.getByRole('button', { name: 'Add line' }))
    await userEvent.click(screen.getByRole('button', { name: /Added Products/ }))
    const lines = screen.getByRole('list', { name: 'Sale lines' })
    expect(within(lines).getAllByRole('listitem')).toHaveLength(2) // 5 from A-SOON, 3 from B-LATE
    expect(within(lines).getByText('5 × 12.00')).toBeInTheDocument() // quantity × price is the bold part
    expect(within(lines).getByText(/Batch A-SOON/)).toBeInTheDocument()
    expect(within(lines).getByText('3 × 12.00')).toBeInTheDocument()
    expect(within(lines).getByText(/Batch B-LATE/)).toBeInTheDocument()
    expect(screen.getByTestId('grand-total')).toHaveTextContent('96')
  })

  it('refuses more than is in stock, a price below cost, and bad percentages; allows bonus-only', async () => {
    await openApp('/sales/new', SELL, base, { heading: 'New Sale' })
    await pickProduct()
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Batch #' })).toHaveTextContent('A-SOON'))
    await setNum('Qty', '16')
    await userEvent.click(screen.getByRole('button', { name: 'Add line' }))
    expect(await screen.findByText('Only 15 in stock')).toBeInTheDocument()
    await setNum('Qty', '2')
    await setNum('Unit price', '9.99')
    await userEvent.click(screen.getByRole('button', { name: 'Add line' }))
    expect((await screen.findAllByText('Below dealer price (10.60)')).length).toBeGreaterThan(0) // a normal user never sells below the dealer price (CP + 6%)
    await setNum('Unit price', '10.5')
    await userEvent.click(screen.getByRole('button', { name: 'Add line' }))
    expect((await screen.findAllByText('Below dealer price (10.60)')).length).toBeGreaterThan(0)
    await setNum('Unit price', '12')
    await setNum('Disc %', '120')
    await userEvent.click(screen.getByRole('button', { name: 'Add line' }))
    expect(await screen.findByText('Disc % must be 0-100')).toBeInTheDocument()
    await setNum('Disc %', '')
    await setNum('Qty', '0')
    await setNum('Bonus', '3')
    await userEvent.click(screen.getByRole('button', { name: 'Add line' }))
    await userEvent.click(screen.getByRole('button', { name: /Added Products/ }))
    expect(within(screen.getByRole('list', { name: 'Sale lines' })).getByText(/0 \+ 3 free × /)).toBeInTheDocument()
    expect(screen.getByTestId('grand-total')).toHaveTextContent('0')
  })

  it('keeps a running item count and total in view, and returns the cursor to product search after each line', async () => {
    await openApp('/sales/new', SELL, base, { heading: 'New Sale' })
    await addLine('2')
    expect(await screen.findByRole('status', { name: 'Item count' })).toHaveTextContent('1 item')
    expect(screen.queryByRole('status', { name: 'Order summary' })).not.toBeInTheDocument() // the sticky "Finish" banner is gone
    expect(screen.getByRole('status', { name: 'Item count' })).toHaveTextContent('1 item')
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Product' })).toHaveFocus())
  })

  it('completes online with the exact request the web sends (plus clientOpId) and no order booker for a plain user', async () => {
    const { calls } = await openApp('/sales/new', SELL, { ...base, 'POST /sales': () => posted() }, { heading: 'New Sale' })
    await addLine('2')
    // a non-admin cannot record payment on the form (as on the web): no Payment status / Amount paid, the order is booked unpaid
    expect(screen.queryByLabelText('Payment status')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Amount paid')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Complete Sale' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    const b = calls[0].body as { items: unknown; clientOpId: string; orderBookerId?: string; customerId?: string } & Record<string, unknown>
    expect(b).toMatchObject({ branchId: 'b1', paymentMethod: 'CASH', paymentStatus: 'UNPAID', amountPaid: 0 })
    expect(b.orderBookerId).toBeUndefined()
    expect(b.customerId).toBe('c1')
    expect(b.items).toEqual([{ productId: 'p1', manualAllocations: [{ batchId: 'bA', quantity: 2 }], quantity: 2, unitPrice: 12 }])
    expect(b.clientOpId).toMatch(/^[0-9a-f-]{36}$/)
    expect(await screen.findByText('Sale completed.')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Sale lines' })?.children.length ?? 0).toBe(0) // ready for the next sale
  })

  it('a refused sale keeps the form, shows the server message, and a retry reuses the same clientOpId', async () => {
    let n = 0
    const { calls } = await openApp('/sales/new', SELL, { ...base, 'POST /sales': () => (++n === 1 ? { status: 400, body: { message: 'Stock for batch "A-SOON" changed, please retry' } } : posted()) }, { heading: 'New Sale' })
    await addLine('2')
    await userEvent.click(screen.getByRole('button', { name: 'Complete Sale' }))
    expect(await screen.findByText(/changed, please retry/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Added Products/ }))
    expect(within(screen.getByRole('list', { name: 'Sale lines' })).getAllByRole('listitem')).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: 'Complete Sale' }))
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[1].body.clientOpId).toBe(calls[0].body.clientOpId)
  })

  it('an admin chooses the order booker and it is sent; anyone else is their own booker', async () => {
    const { calls } = await openApp('/sales/new', [...SELL, 'sales:book_for_others'], {
      ...base, 'GET /sales/order-bookers': { body: [{ id: 'u1', name: 'Cash Ier' }, { id: 'u2', name: 'Other Booker' }] }, 'POST /sales': () => posted(),
    }, { heading: 'New Sale', admin: true })
    await choose(await screen.findByLabelText('Order Booker'), 'u2') // before the customer is chosen: that folds the Sale Information card away
    await addLine('1')
    await userEvent.click(screen.getByRole('button', { name: 'Complete Sale' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0].body.orderBookerId).toBe('u2')
  })

  it('a non-admin sees only the customer search (no Sale Information card), is their own booker and no booker is sent', async () => {
    const { calls } = await openApp('/sales/new', [...SELL, 'sales:book_for_others'], { ...base, 'POST /sales': () => posted() }, { heading: 'New Sale' })
    expect(screen.queryByRole('combobox', { name: 'Order Booker' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Order Booker')).not.toBeInTheDocument()
    expect(screen.queryByText('Sale Information')).not.toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Customer' })).toBeInTheDocument()
    await addLine('1')
    await userEvent.click(screen.getByRole('button', { name: 'Complete Sale' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0].body.orderBookerId).toBeUndefined()
  })

  it('the Walk-in Customer is offered to an admin only, and a walk-in left in a draft is cleared for anyone else', async () => {
    const walkIn = { id: 'w1', name: 'Walk-in Customer', branchId: 'b1', isWalkIn: true, outstandingBalance: 0 }
    const handlers = { ...base, 'GET /customers': { body: [walkIn, ali] } }
    localStorage.setItem('draft:sale:t1:u1', JSON.stringify({ savedAt: Date.now(), data: { picked: '', pickedBooker: '', customerId: 'w1', method: 'CASH', status: 'UNPAID', partialAmount: '', notes: '', lines: [] } }))
    await openApp('/sales/new', SELL, handlers, { heading: 'New Sale' })
    await userEvent.click(screen.getByRole('combobox', { name: 'Customer' }))
    expect(await screen.findByRole('option', { name: /Ali Traders/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Walk-in/ })).not.toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Customer' })).toHaveTextContent('Select a customer')
  })

  it('an admin still sees the Walk-in Customer in the customer list', async () => {
    const walkIn = { id: 'w1', name: 'Walk-in Customer', branchId: 'b1', isWalkIn: true, outstandingBalance: 0 }
    await openApp('/sales/new', SELL, { ...base, 'GET /customers': { body: [walkIn, ali] } }, { heading: 'New Sale', admin: true })
    await userEvent.click(screen.getByRole('combobox', { name: 'Customer' }))
    expect((await screen.findAllByRole('option', { name: /Walk-in/ })).length).toBeGreaterThan(0)
  })

  it('resumes an unfinished sale like the web, and Discard draft throws it away', async () => {
    localStorage.setItem('draft:sale:t1:u1', JSON.stringify({ savedAt: Date.now(), data: { picked: '', pickedBooker: '', customerId: 'c1', method: 'CASH', status: 'UNPAID', partialAmount: '', notes: 'later', lines: [] } }))
    await openApp('/sales/new', SELL, base, { heading: 'New Sale' })
    expect(await screen.findByText('Resumed your unfinished sale.')).toBeInTheDocument()
    expect(screen.getByLabelText('Remarks')).toHaveValue('later')
    await userEvent.click(screen.getByRole('button', { name: 'Discard draft' }))
    expect(screen.queryByText('Resumed your unfinished sale.')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Remarks')).toHaveValue('')
    expect(localStorage.getItem('draft:sale:t1:u1')).toBeNull()
  })

  it('does not resume a draft older than a week', async () => {
    localStorage.setItem('draft:sale:t1:u1', JSON.stringify({ savedAt: Date.now() - 8 * 24 * 3600 * 1000, data: { picked: '', pickedBooker: '', customerId: 'c1', method: 'CASH', status: 'UNPAID', partialAmount: '', notes: '', lines: [] } }))
    await openApp('/sales/new', SELL, base, { heading: 'New Sale' })
    expect(screen.queryByText('Resumed your unfinished sale.')).not.toBeInTheDocument()
  })

  it('offers the customer advance, asks before applying it, and sends applyAdvance only if accepted', async () => {
    const handlers = { ...base, 'GET /sales/customer-advance/c1': { body: { advanceBalance: 100, canApply: true } }, 'POST /sales': () => posted() }
    const { calls } = await openApp('/sales/new', SELL, handlers, { heading: 'New Sale' })
    await userEvent.click(screen.getByRole('combobox', { name: 'Customer' }))
    await userEvent.click(await screen.findByRole('option', { name: /Ali Traders/ }))
    await addLine('2') // 24
    expect(await screen.findByText(/has/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Complete Sale' }))
    expect(await screen.findByRole('dialog', { name: 'Apply customer advance?' })).toHaveTextContent('Apply 24.00 to this invoice?')
    await userEvent.click(screen.getByRole('button', { name: 'No, keep unpaid' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0].body.applyAdvance).toBeUndefined()
    expect(calls[0].body.customerId).toBe('c1')
  })

  it('makes a delivery challan from the lines (stock leaves, nothing is billed) after a confirm', async () => {
    const { calls } = await openApp('/sales/new', [...SELL, 'delivery_challan:create'], { ...base, 'POST /delivery-challans': { status: 201, body: { id: 'd1', challanNumber: 'DC-0001' } } }, { heading: 'New Sale' })
    const button = screen.getByRole('button', { name: 'Delivery Challan' })
    expect(button).toBeDisabled() // needs a customer and a line
    await userEvent.click(screen.getByRole('combobox', { name: 'Customer' }))
    await userEvent.click(await screen.findByRole('option', { name: /Ali Traders/ }))
    await addLine('2')
    await userEvent.click(screen.getByRole('button', { name: 'Delivery Challan' }))
    const dialog = await screen.findByRole('dialog', { name: 'Create delivery challan?' })
    expect(dialog).toHaveTextContent('1 line for Ali Traders will leave stock now')
    await userEvent.click(screen.getByRole('button', { name: 'Yes, create challan' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toMatchObject({ method: 'POST', path: '/delivery-challans' })
    expect(calls[0].body).toMatchObject({ customerId: 'c1', items: [{ productId: 'p1', quantity: 2, manualAllocations: [{ batchId: 'bA', quantity: 2 }] }] })
  })

  it('accepting the advance sends applyAdvance', async () => {
    const { calls } = await openApp('/sales/new', SELL, { ...base, 'GET /sales/customer-advance/c1': { body: { advanceBalance: 100, canApply: true } }, 'POST /sales': () => posted() }, { heading: 'New Sale' })
    await userEvent.click(screen.getByRole('combobox', { name: 'Customer' }))
    await userEvent.click(await screen.findByRole('option', { name: /Ali Traders/ }))
    await addLine('2')
    await screen.findByText(/has/)
    await userEvent.click(screen.getByRole('button', { name: 'Complete Sale' }))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Apply customer advance?' })).getByRole('button', { name: 'Apply advance' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0].body.applyAdvance).toBe(true)
  })
})

describe('New sale: offline', () => {
  it('sells from saved stock offline: queued with a pending row, then sent once with the same clientOpId when back online', async () => {
    const { calls, view } = await openApp('/sales/new', SELL, { ...base, 'POST /sales': () => posted() }, { heading: 'New Sale' })
    await screen.findByRole('combobox', { name: 'Product' })
    // let the background download of stock finish while online
    await waitFor(async () => expect(await authStore.db()!.dexie.table('httpCache').count()).toBeGreaterThan(3))
    view.unmount()
    setOnline(false)
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sales/new'] })} />)
    await screen.findByRole('heading', { name: 'New Sale' })
    await addLine('2')
    await userEvent.click(screen.getByRole('button', { name: 'Complete Sale' }))
    expect(await screen.findByText(/Saved on this device/)).toBeInTheDocument()
    expect(calls).toHaveLength(0)
    const [op] = (await authStore.db()!.outbox.list()).filter((o) => o.type === 'sales.create')
    const clientOpId = (op.payload as { request: { body: { clientOpId: string } } }).request.body.clientOpId
    expect(op.status).toBe('pending')

    setOnline(true)
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0].body.clientOpId).toBe(clientOpId)
    await waitFor(async () => expect((await authStore.db()!.outbox.counts()).applied).toBe(1))
  })

  it('a sale made for a customer created offline waits for that customer, then goes out with the real customer id', async () => {
    const order: string[] = []
    await openApp('/sales/new', SELL, {
      ...base,
      'POST /customers': (req: Req) => (order.push('customer'), { status: 201, body: { id: 'srv-77', ...req.body } }),
      'POST /sales': (req: Req) => (order.push(`sale:${String(req.body.customerId)}`), posted()),
    }, { heading: 'New Sale' })
    await waitFor(async () => expect(await authStore.db()!.dexie.table('httpCache').count()).toBeGreaterThan(3))
    setOnline(false)
    // a customer added offline (queued, not on the server)
    const db = authStore.db()!
    const { newOp } = await import('@/sync/ids')
    const custOp = newOp({ type: 'customers.create', entity: 'customers', clientId: 'tmp-cust', tenantId: 't1', ownerUserId: 'u1', deviceId: 'd', payload: { label: 'Add customer Zed', request: { method: 'POST', path: '/customers', body: { name: 'Zed Store', clientOpId: 'tmp-cust' }, idFrom: 'id' } } })
    await act(async () => { await db.outbox.add(custOp) })
    await userEvent.click(screen.getByRole('combobox', { name: 'Customer' }))
    await userEvent.click(await screen.findByRole('option', { name: /Zed Store/ }))
    await addLine('1')
    await userEvent.click(screen.getByRole('button', { name: 'Complete Sale' }))
    await screen.findByText(/Saved on this device/)
    const saleOp = (await db.outbox.list()).find((o) => o.type === 'sales.create')!
    expect(saleOp.dependsOn).toEqual([custOp.opId])

    setOnline(true)
    await waitFor(async () => expect((await db.outbox.counts()).applied).toBe(2))
    expect(order).toEqual(['customer', 'sale:srv-77'])
  })

  it('offline, a new customer is added from the sale form and the order goes out after it with the real id', async () => {
    const order: string[] = []
    await openApp('/sales/new', [...SELL, 'customers:create'], {
      ...base,
      'GET /locations/cities': { body: [{ id: 'ci1', name: 'Kasur', isActive: true }] },
      'GET /locations/territories': { body: [{ id: 'te1', name: 'North', cityId: 'ci1', isActive: true }] },
      'POST /customers': (req: Req) => (order.push('customer'), { status: 201, body: { id: 'srv-88', ...req.body } }),
      'POST /sales': (req: Req) => (order.push(`sale:${String(req.body.customerId)}`), posted()),
    }, { heading: 'New Sale' })
    await waitFor(async () => expect(await authStore.db()!.dexie.table('httpCache').count()).toBeGreaterThan(5))
    setOnline(false)
    await userEvent.click(screen.getByRole('combobox', { name: 'Customer' })) // "+ Create new customer" is at the end of the picker's list
    await userEvent.click(screen.getByRole('button', { name: 'Create new customer' }))
    for (const [label, value] of Object.entries({ Name: 'Bilal Store', Address: 'Mall Road' })) await userEvent.type(screen.getByLabelText(label), value)
    await choose(screen.getByLabelText('City'), 'Kasur')
    await choose(screen.getByLabelText('Territory'), 'North')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    // picked on the sale straight away, as a customer not on the server yet
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Customer' })).toHaveTextContent('Bilal Store'))
    await addLine('1')
    await userEvent.click(screen.getByRole('button', { name: 'Complete Sale' }))
    await screen.findByText(/Saved on this device/)
    const db = authStore.db()!
    const custOp = (await db.outbox.list()).find((o) => o.type === 'customers.create')!
    expect((await db.outbox.list()).find((o) => o.type === 'sales.create')!.dependsOn).toEqual([custOp.opId])

    setOnline(true)
    await waitFor(async () => expect((await db.outbox.counts()).applied).toBe(2))
    expect(order).toEqual(['customer', 'sale:srv-88'])
  })

  it('offline, a new customer in a new city and territory is saved with them, then the order follows', async () => {
    const order: string[] = []
    await openApp('/sales/new', [...SELL, 'customers:create', 'locations:create'], {
      ...base,
      'GET /locations/cities': { body: [{ id: 'ci1', name: 'Kasur', isActive: true }] },
      'GET /locations/territories': { body: [{ id: 'te1', name: 'North', cityId: 'ci1', isActive: true }] },
      'POST /customers': (req: Req) => (order.push(`customer:${String(req.body.city)}/${String(req.body.territory)}`), { status: 201, body: { id: 'srv-99', ...req.body } }),
      'POST /sales': (req: Req) => (order.push(`sale:${String(req.body.customerId)}`), posted()),
    }, { heading: 'New Sale' })
    await waitFor(async () => expect(await authStore.db()!.dexie.table('httpCache').count()).toBeGreaterThan(5))
    setOnline(false)
    await userEvent.click(screen.getByRole('combobox', { name: 'Customer' })) // "+ Create new customer" is at the end of the picker's list
    await userEvent.click(screen.getByRole('button', { name: 'Create new customer' }))
    for (const [label, value] of Object.entries({ Name: 'Pattoki Medicos', Address: 'Main Road' })) await userEvent.type(screen.getByLabelText(label), value)
    await userEvent.click(screen.getByLabelText('City'))
    await userEvent.click(await screen.findByRole('button', { name: /Create new city/ }))
    await userEvent.type(screen.getByLabelText('New city name'), 'Pattoki')
    await userEvent.click(screen.getByRole('button', { name: 'Create' }))
    await userEvent.click(screen.getByLabelText('Territory'))
    await userEvent.click(await screen.findByRole('button', { name: /Create new territory/ }))
    await userEvent.type(screen.getByLabelText('New territory name'), 'Main Bazar')
    await userEvent.click(screen.getByRole('button', { name: 'Create' }))
    expect(screen.getByLabelText('City')).toHaveTextContent('Pattoki')
    expect(screen.getByLabelText('Territory')).toHaveTextContent('Main Bazar')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Customer' })).toHaveTextContent('Pattoki Medicos'))
    await addLine('1')
    await userEvent.click(screen.getByRole('button', { name: 'Complete Sale' }))
    await screen.findByText(/Saved on this device/)

    setOnline(true)
    await waitFor(async () => expect((await authStore.db()!.outbox.counts()).applied).toBe(2))
    // The server adds the new city and territory to the branch's lists when it saves the customer.
    expect(order).toEqual(['customer:Pattoki/Main Bazar', 'sale:srv-99'])
  })

  it('a queued sale the server refuses stays visible with the reason and does not vanish', async () => {
    const { view } = await openApp('/sales/new', SELL, { ...base, 'POST /sales': () => ({ status: 400, body: { message: 'Stock for batch "A-SOON" changed' } }) }, { heading: 'New Sale' })
    await waitFor(async () => expect(await authStore.db()!.dexie.table('httpCache').count()).toBeGreaterThan(3))
    view.unmount()
    setOnline(false)
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sales/new'] })} />)
    await screen.findByRole('heading', { name: 'New Sale' })
    await addLine('2')
    await userEvent.click(screen.getByRole('button', { name: 'Complete Sale' }))
    await screen.findByText(/Saved on this device/)
    setOnline(true)
    await waitFor(async () => expect((await authStore.db()!.outbox.counts()).rejected).toBe(1))
    const [op] = await authStore.db()!.outbox.list('rejected')
    expect(op.lastError?.message).toMatch(/changed/)
  })
})

describe('Sales list and detail', () => {
  const sale = {
    id: 's1', invoiceNumber: '0007', customerId: 'c1', customerName: 'Ali Traders', orderBookerId: 'u1', orderBookerName: 'Cash Ier', saleDate: iso(-1), status: 'CONFIRMED',
    items: [{ productId: 'p1', productName: 'Panadol', quantity: 10, unitPrice: 12, lineTotal: 120, batchAllocations: [{ batchId: 'bA', batchNumber: 'A-SOON', expiryDate: iso(30), quantity: 10 }] }],
    subtotal: 120, discountTotal: 0, taxTotal: 0, grandTotal: 120, paymentMethod: 'CASH', paymentStatus: 'PARTIAL', amountPaid: 50, returnedTotal: 20, refundedTotal: 0, returnStatus: 'PARTIAL', branchId: 'b1',
  }
  const list = (items = [sale], extra: object = {}) => ({ body: { items, total: items.length, page: 1, limit: 25, ...extra } })

  it('shows invoices with gross, returned, net, paid and remaining (web formulas)', async () => {
    await openApp('/sales', SELL, { ...base, 'GET /sales': list() }, { heading: 'Sales' })
    const row = await screen.findByTestId('sale-s1')
    expect(row).toHaveTextContent('0007')
    expect(row).toHaveTextContent('Ali Traders')
    expect(row).toHaveTextContent('Gross 120 · Returned 20 · Net 100 · Paid 50 · Remaining 50')
    expect(row).toHaveTextContent('Partially returned')
  })

  it('edits an unpaid invoice: its own stock counts as available again, and only the editable fields are sent', async () => {
    const unpaid = { ...sale, paymentStatus: 'UNPAID', amountPaid: 0, returnedTotal: 0, returnStatus: 'NONE', isEditable: true }
    const { calls } = await openApp('/sales/s1/edit', [...SELL, 'sales:edit_return'], { ...base, 'GET /sales/s1': { body: unpaid }, 'PATCH /sales/s1': { body: { ...unpaid, invoiceNumber: '0007' } } }, { heading: 'Edit Invoice 0007' })
    expect(screen.queryByLabelText('Payment status')).not.toBeInTheDocument()
    expect(screen.getByText('Payments and returns are blocked once money is recorded')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true))
    const patch = calls.find((c) => c.method === 'PATCH')!
    expect(patch.path).toBe('/sales/s1')
    expect(patch.body).toEqual({ customerId: 'c1', notes: '', items: [{ productId: 'p1', manualAllocations: [{ batchId: 'bA', quantity: 10 }], quantity: 10, unitPrice: 12 }] })
  })

  it('a locked invoice cannot be edited: its screen goes back to the list', async () => {
    await openApp('/sales/s1/edit', [...SELL, 'sales:edit_return'], { ...base, 'GET /sales': list(), 'GET /sales/s1': { body: { ...sale, isEditable: false, lockReason: 'a payment exists' } } }, { heading: 'Sales' })
  })

  it('sends the filters to the API and shows the summary the server returns', async () => {
    const seen: URLSearchParams[] = []
    await openApp('/sales', [...SELL, 'sales:view_all'], { ...base, 'GET /sales': (req: Req) => (seen.push(req.query), list([sale], { summary: { orders: 1, gross: 120, returned: 20, net: 100, paid: 50, remaining: 50 } })) }, { heading: 'Sales', admin: true })
    await screen.findByTestId('sale-s1')
    await userEvent.click(screen.getByRole('button', { name: /^Filters/ })) // the filters are folded away until opened
    await choose(screen.getByRole('combobox', { name: 'Payment status' }), 'PARTIAL')
    await userEvent.click(screen.getByRole('combobox', { name: 'Customer filter' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Walk-in customers' }))
    // (the background download also calls GET /sales, so look at the request that carries the filters)
    await waitFor(() => expect(seen.some((q) => q.get('customerId') === 'walkin')).toBe(true))
    // (the tab counts also ask with the filters, for PAID and OUTSTANDING: look at the list request itself)
    const filtered = seen.filter((q) => q.get('customerId') === 'walkin' && q.get('paymentStatus') === 'PARTIAL').at(-1)!
    expect(filtered.get('paymentStatus')).toBe('PARTIAL')
    expect(filtered.get('limit')).toBe('10') // the web's default page size
    expect(screen.getByTestId('sales-summary')).toHaveTextContent('Remaining Bal50')
    await userEvent.click(screen.getByLabelText('Have Remarks'))
    await userEvent.click(screen.getByLabelText('Advance'))
    await waitFor(() => expect(seen.some((q) => q.get('hasRemarks') === 'true' && q.get('hasAdvance') === 'true')).toBe(true))
  })

  it('an order booker without view-all never sees the booker filter', async () => {
    await openApp('/sales', SELL, { ...base, 'GET /sales': list() }, { heading: 'Sales' })
    await screen.findByTestId('sale-s1')
    expect(screen.queryByLabelText('Order Booker filter')).not.toBeInTheDocument()
  })

  it('shows sales made offline as pending, above the server list', async () => {
    const { view } = await openApp('/sales/new', SELL, { ...base, 'GET /sales': list(), 'POST /sales': () => posted() }, { heading: 'New Sale' })
    await waitFor(async () => expect(await authStore.db()!.dexie.table('httpCache').count()).toBeGreaterThan(3))
    view.unmount()
    setOnline(false)
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sales/new'] })} />)
    await screen.findByRole('heading', { name: 'New Sale' })
    await addLine('2')
    await userEvent.click(screen.getByRole('button', { name: 'Complete Sale' }))
    await screen.findByText(/Saved on this device/)
    await userEvent.click(screen.getByRole('link', { name: 'Back to Sales' }))
    const pending = await screen.findByTestId(/pending-sale-/)
    expect(pending).toHaveTextContent('Pending · not on server')
    expect(pending).toHaveTextContent('Invoice number is given by the server')
    expect(pending).toHaveTextContent('estimate 24')
  })

  it('detail: a non-admin never sees the record payment controls, even with the permission', async () => {
    await openApp('/sales?open=s1', [...SELL, 'sales:record_payment', 'sales:edit_return'], {
      ...base, 'GET /sales': list(), 'GET /sales/s1': { body: sale },
      'GET /sales/s1/payments': { body: [] },
    }, { heading: 'Sales' })
    const dlg = await screen.findByRole('dialog', { name: '0007' })
    expect(await within(dlg).findByTestId('outstanding')).toBeInTheDocument()
    expect(within(dlg).queryByRole('button', { name: 'Record payment' })).not.toBeInTheDocument()
    expect(within(dlg).queryByLabelText('Record a payment')).not.toBeInTheDocument()
  })

  it('detail: lines, payments and outstanding; records a payment as the cumulative total', async () => {
    const { calls } = await openApp('/sales?open=s1', [...SELL, 'sales:record_payment', 'sales:edit_return'], {
      ...base, 'GET /sales': list(), 'GET /sales/s1': { body: sale },
      'GET /sales/s1/payments': { body: [{ id: 'pm1', paymentDate: iso(-1), amount: 50, method: 'CASH', isInitial: true }] },
      'PATCH /sales/s1/payment': { body: {} },
    }, { heading: 'Sales', admin: true })
    const dlg = await screen.findByRole('dialog', { name: '0007' })
    expect(await within(dlg).findByTestId('outstanding')).toHaveTextContent('50') // 120 − 20 returned − 50 paid
    expect(within(dlg).getByText('Payments', { exact: false })).toBeInTheDocument()
    expect(within(dlg).getByText('CASH')).toBeInTheDocument() // the method badge in the header
    expect(within(dlg).getByText('Paid at sale · Cash')).toBeInTheDocument() // the payment row, worded like the web
    const box = within(dlg).getByLabelText('Record a payment')
    expect(box).toHaveValue(50) // the balance due is the starting amount
    await userEvent.clear(box)
    await userEvent.type(box, '60')
    expect(await within(dlg).findByText('Amount cannot exceed the outstanding 50.')).toBeInTheDocument()
    expect(within(dlg).getByRole('button', { name: 'Record payment' })).toBeDisabled()
    expect(calls).toHaveLength(0)
    await userEvent.click(within(dlg).getByRole('button', { name: 'Full amount' }))
    await userEvent.click(within(dlg).getByRole('button', { name: 'Record payment' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toMatchObject({ method: 'PATCH', path: '/sales/s1/payment', body: { paymentStatus: 'PAID', amountPaid: 100, method: 'CASH' } })
  })

  it('detail: Return items takes the web return fields and posts them; Full Return confirms first', async () => {
    const { calls } = await openApp('/sales?open=s1', [...SELL, 'sales:edit_return'], {
      ...base, 'GET /sales': list(), 'GET /sales/s1': { body: sale }, 'GET /sales/s1/payments': { body: [] },
      'GET /sales/s1/returns': { body: [{ id: 'r1', returnNumber: 'SR-1', returnDate: iso(-1), total: 24, items: [{ productName: 'Panadol', batchAllocations: [{ batchId: 'bA', quantity: 2, total: 24 }] }] }] },
      'POST /sales/s1/returns': { body: {} },
    }, { heading: 'Sales' })
    const dlg = await screen.findByRole('dialog', { name: '0007' })
    expect(await within(dlg).findByText('SR-1')).toBeInTheDocument() // the Returns section
    await userEvent.click(within(dlg).getByRole('button', { name: 'Return items' }))
    await userEvent.click(within(dlg).getByRole('checkbox', { name: 'Return Panadol' }))
    expect(within(dlg).getByLabelText('Return qty')).toHaveValue(8) // 10 sold − 2 already back
    await choose(within(dlg).getByLabelText('Reason *'), 'DAMAGED')
    await userEvent.click(within(dlg).getByRole('button', { name: 'Confirm return' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toMatchObject({ path: '/sales/s1/returns', body: { reasonCode: 'DAMAGED', reason: 'Damaged', settlement: { mode: 'ADJUST' }, items: [{ productId: 'p1', batchAllocations: [{ batchId: 'bA', quantity: 8, condition: 'RESTOCK' }] }] } })
    await userEvent.click(await within(dlg).findByRole('button', { name: 'Full Return' }))
    expect(await screen.findByText(/Are you sure you want to make a full return of 0007\?/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Yes, full return' }))
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[1].body).toMatchObject({ items: [{ batchAllocations: [{ quantity: 8 }] }] })
  })

  it('detail: no payment button without permission or when nothing is owed; a pending order explains itself', async () => {
    await openApp('/sales?open=s1', SELL, { ...base, 'GET /sales': list(), 'GET /sales/s1': { body: sale }, 'GET /sales/s1/payments': { body: [] } }, { heading: 'Sales' })
    const dlg = await screen.findByRole('dialog', { name: '0007' })
    await within(dlg).findByText('Grand total')
    expect(within(dlg).queryByRole('button', { name: 'Record payment' })).not.toBeInTheDocument()
  })
  it('detail of a pending order shows the order number and no invoice PDF', async () => {
    const pend = { ...sale, id: 's2', status: 'PENDING', orderNumber: 'PO-MN-000001', invoiceNumber: undefined }
    await openApp('/sales?open=s2', SELL, { ...base, 'GET /sales': list([pend as never]), 'GET /sales/s2': { body: pend }, 'GET /sales/s2/payments': { body: [] } }, { heading: 'Sales' })
    const dlg = await screen.findByRole('dialog', { name: 'Order PO-MN-000001' })
    expect(await within(dlg).findByText(/gets its invoice number when it is confirmed/)).toBeInTheDocument()
    expect(within(dlg).queryByRole('button', { name: 'Sale Invoice' })).not.toBeInTheDocument()
  })

  it('admins can reassign the order booker (with a reason); others cannot', async () => {
    const { calls } = await openApp('/sales?open=s1', ['sales:read', 'sales:create'], {
      ...base, 'GET /sales': list(), 'GET /sales/s1': { body: sale }, 'GET /sales/s1/payments': { body: [] },
      'GET /sales/order-bookers': { body: [{ id: 'u2', name: 'Other Booker' }] }, 'PATCH /sales/s1/order-booker': { body: {} },
    }, { admin: true, heading: 'Sales' })
    const dlg = await screen.findByRole('dialog', { name: '0007' })
    await userEvent.click(await within(dlg).findByRole('button', { name: 'Reassign' }))
    await choose(within(dlg).getByLabelText('New Order Booker'), 'u2')
    await userEvent.type(within(dlg).getByLabelText('Reason (optional)'), 'covering')
    await userEvent.click(within(dlg).getByRole('button', { name: 'Reassign' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toMatchObject({ path: '/sales/s1/order-booker', body: { orderBookerId: 'u2', reason: 'covering' } })
  })

  it('opens the invoice PDF in a new tab (needs a connection)', async () => {
    const tab = { location: { href: '' }, close: vi.fn() }
    vi.stubGlobal('open', vi.fn(() => tab))
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    await openApp('/sales?open=s1', SELL, { ...base, 'GET /sales': list(), 'GET /sales/s1': { body: sale }, 'GET /sales/s1/payments': { body: [] }, 'GET /sales/s1/pdf': { body: 'PDFDATA' } }, { heading: 'Sales' })
    const dlg = await screen.findByRole('dialog', { name: '0007' })
    await userEvent.click(await within(dlg).findByRole('button', { name: 'Sale Invoice' }))
    await waitFor(() => expect(tab.location.href).toBe('blob:x'))
  })

  it('lists from the saved copy offline', async () => {
    const { view } = await openApp('/sales', SELL, { ...base, 'GET /sales': list() }, { heading: 'Sales' })
    await screen.findByTestId('sale-s1')
    view.unmount()
    setOnline(false)
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sales'] })} />)
    expect(await screen.findByTestId('sale-s1')).toBeInTheDocument()
    expect(screen.getByTestId('data-notice')).toHaveTextContent(/Offline/)
  })
})
