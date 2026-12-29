import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { routes } from '@/app/routes'
import { resetDevice } from '@/test/db'
import { mockApi } from '@/test/mock-api'
import { setOnline } from '@/test/open-app'
import { signInAs } from '@/test/sign-in'

beforeEach(async () => {
  await resetDevice()
  setOnline(true)
})

const order = { id: 's9', orderNumber: 'ORD-9', placedAt: new Date().toISOString(), customerName: 'Ali Traders', itemCount: 1, grandTotal: 500 }

describe('Pending Orders: an order confirmed meanwhile', () => {
  it('leaves the saved list once it is found confirmed, even when the list is then read offline', async () => {
    await signInAs(['dashboard:read', 'pending_orders:read', 'sales:read'])
    mockApi({
      'GET /sales/orders/mine': { status: 200, body: [order] },
      'GET /sales/s9': { status: 200, body: { id: 's9', status: 'CONFIRMED', orderNumber: 'ORD-9', items: [], grandTotal: 500 } },
    })
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sales/pending-orders'] })} />)
    await userEvent.click(await screen.findByRole('link', { name: 'Edit' }))
    expect(await screen.findByText('This order is already confirmed')).toBeInTheDocument()
    // Offline from here: the list can only come from the device.
    setOnline(false)
    await waitFor(() => expect(screen.getByRole('link', { name: 'Back to Pending Orders' })).toBeInTheDocument())
    await userEvent.click(screen.getByRole('link', { name: 'Back to Pending Orders' }))
    expect(await screen.findByText('No pending orders')).toBeInTheDocument()
    expect(screen.queryByTestId('pending-order-s9')).not.toBeInTheDocument()
  })
})
