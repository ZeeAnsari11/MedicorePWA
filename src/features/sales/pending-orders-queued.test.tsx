import { act, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { authStore } from '@/auth/auth-store'
import { routes } from '@/app/routes'
import { makeOp, resetDevice } from '@/test/db'
import { mockApi } from '@/test/mock-api'
import { signInAs } from '@/test/sign-in'

beforeEach(resetDevice)

const payload = (withMeta: boolean) => ({
  label: 'Sale · Ali Traders · 500',
  request: { method: 'POST', path: '/sales', body: { branchId: 'b1', customerId: 'c1', items: [{ productId: 'p1', quantity: 2, unitPrice: 250 }] } },
  ...(withMeta ? { meta: { lines: [] } } : {}),
})

describe('Pending Orders: orders made offline', () => {
  it('lists an unsent order with an Edit link to the order form', async () => {
    await signInAs(['dashboard:read', 'pending_orders:read'])
    mockApi({ 'GET /sales/orders/mine': { status: 200, body: [] } })
    await act(async () => authStore.db()!.outbox.add(makeOp({ type: 'sales.create', entity: 'sales', status: 'pending', payload: payload(true) })))
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sales/pending-orders'] })} />)
    const row = await screen.findByTestId(/unsent-order-/)
    expect(row).toHaveTextContent('Sale · Ali Traders · 500')
    expect(row).toHaveTextContent('Not sent yet')
    await waitFor(() => expect(screen.getByRole('link', { name: 'Edit' })).toHaveAttribute('href', expect.stringMatching(/^\/sales\/pending-orders\/queued\/op-/)))
  })

  it('offers no Edit for an order queued before its lines were kept', async () => {
    await signInAs(['dashboard:read', 'pending_orders:read'])
    mockApi({ 'GET /sales/orders/mine': { status: 200, body: [] } })
    await act(async () => authStore.db()!.outbox.add(makeOp({ type: 'sales.create', entity: 'sales', status: 'pending', payload: payload(false) })))
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sales/pending-orders'] })} />)
    await screen.findByTestId(/unsent-order-/)
    expect(screen.queryByRole('link', { name: 'Edit' })).not.toBeInTheDocument()
  })
})
