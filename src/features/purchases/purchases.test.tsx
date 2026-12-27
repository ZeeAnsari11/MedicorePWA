import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { resetDatabases, resetDevice } from '@/test/db'
import { openApp } from '@/test/open-app'

const day = 86_400_000
const iso = (d: number) => new Date(Date.now() + d * day).toISOString()
const purchase = {
  id: 'pu1', purchaseNumber: 'PU-0001', vendorId: 'v1', vendorName: 'City Pharma', status: 'RECEIVED', paymentStatus: 'PARTIAL', purchaseDate: iso(-2), branchId: 'b1',
  items: [{ productId: 'p1', productName: 'Panadol', batchId: 'bA', batchNumber: 'A-1', expiryDate: iso(200), quantity: 10, purchasePrice: 100, sellingPrice: 120, lineTotal: 1000, inStockQuantity: 6 }],
  subtotal: 1000, discountTotal: 0, taxTotal: 0, grandTotal: 1000, amountPaid: 400, returnedTotal: 0, rateBasis: 'TP',
}
const PERMS = ['purchases:read', 'purchases:return', 'purchases:record_payment']
const handlers = (extra: object = {}) => ({
  'GET /vendors': { body: [] }, 'GET /purchases': { body: { items: [purchase], total: 1, page: 1, limit: 25 } }, 'GET /purchases/pu1': { body: purchase },
  'GET /purchases/pu1/payments': { body: [{ id: 'pm1', paymentNumber: '12', paymentDate: iso(-2), amount: 400, method: 'CASH', isInitial: true, recordedBy: 'Cash Ier' }] },
  'GET /purchases/pu1/returns': { body: [] }, ...extra,
})

describe('Purchase detail: the web layout and rules', () => {
  beforeEach(async () => { await resetDatabases(); await resetDevice() })
  afterEach(() => { localStorage.clear() })

  it('shows the payment table, Outstanding and a payment form that starts at 0 and cannot exceed what is owed', async () => {
    const { calls } = await openApp('/purchases?open=pu1', PERMS, handlers({ 'PATCH /purchases/pu1/payment': { body: {} } }), { heading: 'Purchases', admin: true })
    const dlg = await screen.findByRole('dialog', { name: 'PU-0001' })
    expect(await within(dlg).findByText('Recorded by')).toBeInTheDocument()
    expect(within(dlg).getByText('Paid at purchase')).toBeInTheDocument()
    expect(within(dlg).getByTestId('outstanding')).toHaveTextContent('600')
    const box = within(dlg).getByLabelText('Record a payment')
    expect(box).toHaveValue(0)
    expect(within(dlg).getByRole('button', { name: 'Record payment' })).toBeDisabled()
    await userEvent.clear(box); await userEvent.type(box, '700')
    expect(await within(dlg).findByText('Amount cannot exceed the outstanding 600.')).toBeInTheDocument()
    await userEvent.click(within(dlg).getByRole('button', { name: 'Full amount' }))
    await userEvent.click(within(dlg).getByRole('button', { name: 'Record payment' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toMatchObject({ path: '/purchases/pu1/payment', body: { amountPaid: 1000, method: 'CASH' } })
  })

  it('Return items limits each batch to what is still in stock and posts the web return body', async () => {
    const { calls } = await openApp('/purchases?open=pu1', PERMS, handlers({ 'POST /purchases/pu1/returns': { body: {} } }), { heading: 'Purchases' })
    const dlg = await screen.findByRole('dialog', { name: 'PU-0001' })
    await userEvent.click(await within(dlg).findByRole('button', { name: 'Return items' }))
    await userEvent.click(within(dlg).getByRole('checkbox', { name: 'Return Panadol' }))
    expect(within(dlg).getByLabelText('Return qty')).toHaveValue(6) // 10 received, only 6 still in stock
    await userEvent.clear(within(dlg).getByLabelText('Return qty'))
    await userEvent.type(within(dlg).getByLabelText('Return qty'), '9')
    expect(await within(dlg).findByText('Return quantities must be between 1 and what can still be returned.')).toBeInTheDocument()
    expect(within(dlg).getByRole('button', { name: 'Confirm return' })).toBeDisabled()
    await userEvent.clear(within(dlg).getByLabelText('Return qty'))
    await userEvent.type(within(dlg).getByLabelText('Return qty'), '2')
    await userEvent.click(within(dlg).getByRole('button', { name: 'Confirm return' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toMatchObject({ path: '/purchases/pu1/returns', body: { reasonCode: 'OTHER', reason: 'Other', items: [{ productId: 'p1', batchId: 'bA', quantity: 2 }] } })
  })
})
