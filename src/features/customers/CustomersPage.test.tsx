import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '@/app/routes'
import { authStore } from '@/auth/auth-store'
import type { QueuedPayload } from '@/offline/replay-transport'
import { resetDatabases, resetDevice } from '@/test/db'
import { signInAs } from '@/test/sign-in'
import { choose } from '../../test-select'

type Cust = { id: string; name: string; phone?: string; address: string; city: string; territory: string; code?: string; isDealer: boolean; branchId: string; outstandingBalance: number; clientOpId?: string; updatedAt?: string }

/** Stand-in for the API's customer endpoints, including the `clientOpId` de-duplication the backend now has. */
function fakeServer(initial: Cust[] = []) {
  const list = [...initial]
  const log: { method: string; path: string; body: Record<string, unknown> }[] = []
  let n = 0
  return {
    list, log,
    routes: {
      'GET /customers': () => ({ body: list.filter((c) => c.name) }),
      'GET /branches': () => ({ body: [{ id: 'b1', name: 'Main', code: 'M', isMain: true, isActive: true }] }),
      'GET /locations/cities': () => ({ body: [{ id: 'ci1', name: 'Kasur', isActive: true }, { id: 'ci2', name: 'Lahore', isActive: true }] }),
      'GET /locations/territories': () => ({ body: [{ id: 'te1', name: 'North', cityId: 'ci1', isActive: true }, { id: 'te2', name: 'South', cityId: 'ci1', isActive: true }] }),
      'POST /customers': (req: { body: unknown }) => {
        const b = req.body as Record<string, unknown>
        log.push({ method: 'POST', path: '/customers', body: b })
        const dup = b.clientOpId ? list.find((c) => c.clientOpId === b.clientOpId) : undefined
        if (dup) return { status: 201, body: dup }
        if (b.code && list.some((c) => c.code === b.code)) return { status: 409, body: { message: 'Another customer already uses this code' } }
        const c = { ...(b as object), id: `srv-${++n}`, outstandingBalance: 0, updatedAt: `T${n}` } as Cust
        list.push(c)
        return { status: 201, body: c }
      },
    } as Record<string, (req: never) => { status?: number; body?: unknown }>,
  }
}

const setOnline = (v: boolean) => {
  Object.defineProperty(navigator, 'onLine', { value: v, configurable: true })
  act(() => void window.dispatchEvent(new Event(v ? 'online' : 'offline')))
}
const ali: Cust = { id: 'c1', name: 'Ali Traders', phone: '0300-1', address: 'Main Rd', city: 'Kasur', territory: 'North', isDealer: true, branchId: 'b1', outstandingBalance: 2500, updatedAt: 'T0' }
const ALL = ['customers:read', 'customers:create', 'customers:update', 'customers:delete']

async function open(permissions = ALL, srv = fakeServer([ali])) {
  await signInAs(permissions, { extraRoutes: srv.routes as never })
  const router = createMemoryRouter(routes, { initialEntries: ['/customers'] })
  const view = render(<RouterProvider router={router} />)
  await screen.findByRole('heading', { name: 'Customers' })
  return { srv, view }
}
const fill = async (v: Record<string, string>) => {
  for (const [label, value] of Object.entries(v)) {
    const el = screen.getByLabelText(label)
    if (el.tagName === 'SELECT' || (el.getAttribute('role') === 'combobox' && el.tagName === 'BUTTON')) await choose(el, value)
    else {
      await userEvent.clear(el)
      await userEvent.type(el, value)
    }
  }
}
const goodForm = { Name: 'Bilal Store', Address: 'Mall Road', City: 'Kasur', Territory: 'North' }

beforeEach(async () => {
  await resetDevice()
  setOnline(true)
})
afterEach(async () => {
  vi.unstubAllGlobals()
  setOnline(true)
  await resetDatabases()
})

describe('Customers: same data and rules as the web app', () => {
  it('lists customers from the API with type and balance, and searches by name/phone/code', async () => {
    await open(ALL, fakeServer([ali, { ...ali, id: 'c2', name: 'Zed Store', phone: '0311-9', isDealer: false, outstandingBalance: 0 }]))
    expect(await screen.findByText('Ali Traders')).toBeInTheDocument()
    expect(within(screen.getByTestId('customer-c1')).getByText('Dealer')).toBeInTheDocument()
    expect(within(screen.getByTestId('customer-c1')).getByText('Balance 2,500')).toBeInTheDocument()
    expect(within(screen.getByTestId('customer-c2')).getByText('Retail')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Search customers'), '0311')
    expect(screen.queryByText('Ali Traders')).not.toBeInTheDocument()
    expect(screen.getByText('Zed Store')).toBeInTheDocument()
  })

  it('filters by city and territory from the filter button, like the web', async () => {
    await open(ALL, fakeServer([ali, { ...ali, id: 'c2', name: 'Zed Store', city: 'Lahore', territory: 'South' }]))
    await screen.findByText('Zed Store')
    await userEvent.click(screen.getByRole('button', { name: /^Filters/ }))
    await userEvent.click(screen.getByRole('button', { name: 'City' }))
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Lahore' }))
    expect(screen.queryByText('Ali Traders')).not.toBeInTheDocument()
    expect(screen.getByText('Zed Store')).toBeInTheDocument()
  })
  it('hides create/edit/delete without the permission', async () => {
    await open(['customers:read'])
    await screen.findByText('Ali Traders')
    expect(screen.queryByRole('button', { name: 'New Customer' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()
  })

  it('applies the web validations and sends nothing when the form is invalid', async () => {
    const { srv } = await open()
    await userEvent.click(await screen.findByRole('button', { name: 'New Customer' }))
    await fill({ Name: 'A' })
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Name must be at least 2 characters')).toBeInTheDocument()
    expect(screen.getByText('Address is required')).toBeInTheDocument()
    expect(screen.getByText('City is required')).toBeInTheDocument()
    expect(srv.log).toHaveLength(0)
  })

  it('creates online with exactly the API\'s fields (plus clientOpId)', async () => {
    const { srv } = await open()
    await userEvent.click(await screen.findByRole('button', { name: 'New Customer' }))
    await fill(goodForm)
    expect(screen.queryByLabelText(/Dealer/)).not.toBeInTheDocument() // a new customer is retail; Dealer is only on edit
    await userEvent.type(screen.getByLabelText('NTN'), '1234567-8')
    await userEvent.type(screen.getByLabelText('License #'), 'DR-77')
    await userEvent.type(screen.getByLabelText('License Exp'), '2027-03-01')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(srv.log).toHaveLength(1))
    expect(Object.keys(srv.log[0].body).sort()).toEqual(['address', 'branchId', 'city', 'clientOpId', 'isDealer', 'licenseExpiry', 'licenseNumber', 'name', 'ntn', 'showOutstandingOnInvoice', 'territory'])
    expect(srv.log[0].body).toMatchObject({ name: 'Bilal Store', branchId: 'b1', city: 'Kasur', territory: 'North', isDealer: false, ntn: '1234567-8', licenseNumber: 'DR-77', licenseExpiry: '2027-03-01', showOutstandingOnInvoice: true })
    expect(await screen.findByText('Bilal Store')).toBeInTheDocument()
    expect((await authStore.db()!.outbox.counts()).pending).toBe(0)
  })

  it('shows the server\'s refusal in the form and keeps nothing queued', async () => {
    const { srv } = await open(ALL, fakeServer([{ ...ali, code: 'C-1' }]))
    await userEvent.click(await screen.findByRole('button', { name: 'New Customer' }))
    await fill({ ...goodForm, Code: 'C-1' })
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Another customer already uses this code')).toBeInTheDocument()
    expect(srv.list).toHaveLength(1)
    expect((await authStore.db()!.outbox.counts()).pending).toBe(0)
  })

  it('edits send only the fields that changed', async () => {
    const srv = fakeServer([ali])
    const patches: unknown[] = []
    srv.routes['PATCH /customers/c1'] = (req: { body: unknown }) => {
      patches.push(req.body)
      return { body: { ...ali, ...(req.body as object) } }
    }
    await open(ALL, srv)
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    await fill({ Territory: 'South' })
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(patches).toHaveLength(1))
    expect(patches[0]).toEqual({ territory: 'South' }) // phone, address, name, city were not touched
  })
})

describe('Customers: offline', () => {
  it('shows the saved list offline with a notice, and still lists after a reload of the screen', async () => {
    const { view } = await open()
    await screen.findByText('Ali Traders')
    view.unmount()
    setOnline(false)
    const router = createMemoryRouter(routes, { initialEntries: ['/customers'] })
    render(<RouterProvider router={router} />)
    expect(await screen.findByText('Ali Traders')).toBeInTheDocument()
    expect(screen.getByTestId('data-notice')).toHaveTextContent(/Offline · showing saved data/)
  })

  it('adds a customer offline as "Pending", then sends it with the same clientOpId when back online', async () => {
    const { srv } = await open()
    await screen.findByText('Ali Traders')
    setOnline(false)
    await userEvent.click(screen.getByRole('button', { name: 'New Customer' }))
    await fill(goodForm)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    const row = (await screen.findByText('Bilal Store')).closest('li')!
    expect(within(row).getByText(/Pending · not on server/)).toBeInTheDocument()
    expect(srv.log).toHaveLength(0)
    const [op] = await authStore.db()!.outbox.list()
    const clientOpId = ((op.payload as QueuedPayload).request.body as { clientOpId: string }).clientOpId
    expect(op.clientId).toBe(clientOpId)

    setOnline(true)
    await waitFor(() => expect(srv.log).toHaveLength(1))
    expect(srv.log[0].body.clientOpId).toBe(clientOpId)
    await waitFor(async () => expect((await authStore.db()!.outbox.counts()).applied).toBe(1))
    await waitFor(() => expect(within(screen.getByText('Bilal Store').closest('li')!).queryByText(/Pending/)).not.toBeInTheDocument())
    expect(srv.list.filter((c) => c.name === 'Bilal Store')).toHaveLength(1)
  })

  it('a request whose answer was lost is retried and the server creates the customer only once', async () => {
    const { srv } = await open()
    await screen.findByText('Ali Traders')
    const real = global.fetch
    let lose = true
    vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
      const res = await real(input, init)
      if (lose && init?.method === 'POST' && String(input).endsWith('/customers')) {
        lose = false
        throw new TypeError('connection lost after the server answered')
      }
      return res
    }))
    await userEvent.click(screen.getByRole('button', { name: 'New Customer' }))
    await fill(goodForm)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(async () => expect((await authStore.db()!.outbox.counts()).applied).toBe(1))
    expect(srv.log).toHaveLength(2) // sent twice, same clientOpId
    expect(srv.log[0].body.clientOpId).toBe(srv.log[1].body.clientOpId)
    expect(srv.list.filter((c) => c.name === 'Bilal Store')).toHaveLength(1)
  })

  it('a queued customer the server later refuses stays visible with the server\'s reason', async () => {
    const { srv } = await open(ALL, fakeServer([{ ...ali, code: 'C-1' }]))
    await screen.findByText('Ali Traders')
    setOnline(false)
    await userEvent.click(screen.getByRole('button', { name: 'New Customer' }))
    await fill({ ...goodForm, Code: 'C-1' })
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Bilal Store')
    setOnline(true)
    const row = async () => (await screen.findByText('Bilal Store')).closest('li')!
    await waitFor(async () => expect(within(await row()).getByText('Needs attention')).toBeInTheDocument())
    expect(within(await row()).getByText(/Another customer already uses this code/)).toBeInTheDocument()
    expect(srv.list).toHaveLength(1)
    expect((await authStore.db()!.outbox.counts()).rejected).toBe(1)
  })

  it('editing a customer that is still pending changes the queued request, not a second one', async () => {
    const { srv } = await open()
    await screen.findByText('Ali Traders')
    setOnline(false)
    await userEvent.click(screen.getByRole('button', { name: 'New Customer' }))
    await fill(goodForm)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    const row = (await screen.findByText('Bilal Store')).closest('li')!
    await userEvent.click(within(row).getByRole('button', { name: 'Edit' }))
    await fill({ Name: 'Bilal & Sons' })
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Bilal & Sons')
    const ops = await authStore.db()!.outbox.list()
    expect(ops).toHaveLength(1)
    setOnline(true)
    await waitFor(() => expect(srv.log).toHaveLength(1))
    expect(srv.log[0].body.name).toBe('Bilal & Sons')
  })

  it('offline edit and delete of a server customer are queued and shown as pending', async () => {
    const srv = fakeServer([ali, { ...ali, id: 'c2', name: 'Zed Store' }])
    const calls: string[] = []
    srv.routes['PATCH /customers/c1'] = (req: { body: unknown }) => (calls.push(`PATCH ${JSON.stringify(req.body)}`), { body: {} })
    srv.routes['DELETE /customers/c2'] = () => (calls.push('DELETE'), { status: 404, body: { message: 'Customer not found' } })
    await open(ALL, srv)
    await screen.findByText('Zed Store')
    setOnline(false)
    await userEvent.click(within(screen.getByTestId('customer-c1')).getByRole('button', { name: 'Edit' }))
    await fill({ Phone: '0333-7' })
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(within(screen.getByTestId('customer-c1')).getByText('Changes pending')).toBeInTheDocument())
    expect(within(screen.getByTestId('customer-c1')).getByText('0333-7')).toBeInTheDocument() // shown, but marked pending

    await userEvent.click(within(screen.getByTestId('customer-c2')).getByRole('button', { name: 'Delete' }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(within(screen.getByTestId('customer-c2')).getByText('Deletion pending')).toBeInTheDocument())
    expect(calls).toEqual([])

    setOnline(true)
    await waitFor(async () => expect((await authStore.db()!.outbox.counts()).applied).toBe(2))
    expect(calls).toEqual(['PATCH {"phone":"0333-7"}', 'DELETE']) // in order; a delete that finds nothing counts as done
  })

  it('deleting a never-sent customer discards it after confirmation', async () => {
    const { srv } = await open()
    await screen.findByText('Ali Traders')
    setOnline(false)
    await userEvent.click(screen.getByRole('button', { name: 'New Customer' }))
    await fill(goodForm)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    const row = (await screen.findByText('Bilal Store')).closest('li')!
    await userEvent.click(within(row).getByRole('button', { name: 'Delete' }))
    expect(screen.getByRole('dialog')).toHaveTextContent(/discards it permanently/)
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByText('Bilal Store')).not.toBeInTheDocument())
    expect(await authStore.db()!.outbox.list()).toHaveLength(0)
    expect(srv.log).toHaveLength(0)
  })

  it('offline, a new city and territory go out with the customer (the server adds them to its lists)', async () => {
    const { srv } = await open(['customers:read', 'customers:create', 'locations:create'])
    await screen.findByText('Ali Traders')
    setOnline(false)
    await userEvent.click(screen.getByRole('button', { name: 'New Customer' }))
    await fill({ Name: 'Bilal Store', Address: 'Mall Road' })
    await userEvent.click(screen.getByLabelText('City'))
    await userEvent.click(await screen.findByRole('button', { name: /Create new city/ }))
    await userEvent.type(screen.getByLabelText('New city name'), 'Pattoki')
    await userEvent.click(screen.getByRole('button', { name: 'Create' }))
    await userEvent.click(screen.getByLabelText('Territory'))
    await userEvent.click(await screen.findByRole('button', { name: /Create new territory/ }))
    await userEvent.type(screen.getByLabelText('New territory name'), 'Main Bazar')
    await userEvent.click(screen.getByRole('button', { name: 'Create' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Bilal Store')
    expect(srv.log).toHaveLength(0)

    setOnline(true)
    await waitFor(() => expect(srv.log).toHaveLength(1))
    expect(srv.log[0].body).toMatchObject({ name: 'Bilal Store', city: 'Pattoki', territory: 'Main Bazar' })
  })
})
