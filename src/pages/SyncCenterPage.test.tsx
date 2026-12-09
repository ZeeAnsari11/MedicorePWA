import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { authStore } from '@/auth/auth-store'
import { routes } from '@/app/routes'
import { makeOp, resetDevice } from '@/test/db'
import { mockApi } from '@/test/mock-api'
import { signInAs } from '@/test/sign-in'

async function open() {
  await signInAs(['dashboard:read', 'sales:read'])
  const router = createMemoryRouter(routes, { initialEntries: ['/more/sync'] })
  render(<RouterProvider router={router} />)
  await screen.findByRole('heading', { name: 'Sync center' })
  // the shell starts the engine for the signed-in account
  await waitFor(() => expect(screen.getByRole('button', { name: 'Sync now' })).toBeEnabled())
}
const seed = (over = {}) => act(async () => authStore.db()!.outbox.add(makeOp(over)))

beforeEach(resetDevice)

describe('Sync center', () => {
  it('shows an empty state when everything is confirmed', async () => {
    await open()
    expect(screen.getByText('Everything on this device is confirmed.')).toBeInTheDocument()
    expect(screen.getByText('No changes waiting')).toBeInTheDocument()
  })

  it('groups ops, then "Sync now" sends the queued request and keeps what the server refused', async () => {
    await open()
    const queued = (label: string) => ({ label, request: { method: 'POST', path: '/sales', body: { x: 1 } } })
    await seed({ type: 'sales.create', status: 'pending', payload: queued('Sale') })
    await seed({ type: 'customers.create', status: 'rejected', lastError: { code: 'x', message: 'Phone is invalid', at: 1 } })
    const attention = await screen.findByRole('region', { name: 'Needs attention' })
    expect(within(attention).getByText('Phone is invalid')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Waiting to send' })).getByText('sales.create')).toBeInTheDocument()
    expect(screen.getByText('2 changes not confirmed yet.')).toBeInTheDocument()

    const api = mockApi({ 'POST /sales': { status: 201, body: { id: 's1' } } })
    await userEvent.click(screen.getByRole('button', { name: 'Sync now' }))
    expect(await screen.findByText(/Sync finished/)).toBeInTheDocument()
    expect(api.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['POST /sales'])
    const counts = await authStore.db()!.outbox.counts()
    expect(counts).toMatchObject({ pending: 0, applied: 1, rejected: 1 }) // the refused one is still there for the user
  })

  it('edits an unsent op from its stored payload', async () => {
    await open()
    const op = makeOp({ payload: { name: 'Old' } })
    await act(async () => authStore.db()!.outbox.add(op))
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    const box = await screen.findByRole('textbox', { name: 'Change details' })
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toContain('Old'))
    await userEvent.clear(box)
    await userEvent.click(box)
    await userEvent.paste('{"name":"New"}')
    await userEvent.click(screen.getByRole('button', { name: 'Save and retry' }))
    await waitFor(async () => expect((await authStore.db()!.outbox.get(op.opId))!.payload).toEqual({ name: 'New' }))
  })

  it('rejects invalid JSON without changing the op', async () => {
    await open()
    const op = makeOp({ payload: { name: 'Old' } })
    await act(async () => authStore.db()!.outbox.add(op))
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    const box = await screen.findByRole('textbox', { name: 'Change details' })
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toContain('Old'))
    await userEvent.type(box, '{{{{')
    await userEvent.click(screen.getByRole('button', { name: 'Save and retry' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('not valid JSON')
    expect((await authStore.db()!.outbox.get(op.opId))!.payload).toEqual({ name: 'Old' })
  })

  it('discard needs a confirmation that says the change is lost; "Keep it" keeps it', async () => {
    await open()
    const op = makeOp({ type: 'sale.create' })
    await act(async () => authStore.db()!.outbox.add(op))
    await userEvent.click(await screen.findByRole('button', { name: 'Discard' }))
    const dialog = screen.getByRole('dialog', { name: 'Discard change' })
    expect(dialog).toHaveTextContent(/permanently lost/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep it' }))
    expect(await authStore.db()!.outbox.get(op.opId)).toBeDefined()

    await userEvent.click(screen.getByRole('button', { name: 'Discard' }))
    await userEvent.click(screen.getByRole('button', { name: 'Discard permanently' }))
    await waitFor(async () => expect(await authStore.db()!.outbox.get(op.opId)).toBeUndefined())
  })
})

describe('Sync center: conflicts', () => {
  async function seedConflict(remote: { deleted?: boolean } = {}) {
    const db = authStore.db()!
    const id = 'cust-1'
    await act(async () => {
      await db.entities.put({
        collection: 'customers', id, data: { name: 'Ali Traders', city: 'Mine', phone: '111' }, syncState: 'conflict', serverUpdatedAt: '2026-01-01T00:00:00.000Z', localUpdatedAt: 1,
        remote: { data: remote.deleted ? {} : { name: 'Ali Traders', city: 'Theirs', phone: '111' }, updatedAt: '2026-01-02T00:00:00.000Z', deleted: !!remote.deleted },
      })
      await db.outbox.add(makeOp({ type: 'customer.update', entity: 'customers', clientId: id, payload: { city: 'Mine' }, expect: { updatedAt: '2026-01-01T00:00:00.000Z' } }))
    })
    return id
  }

  it('lists the conflict, shows yours vs theirs with the fields the user changed, and counts it as needing attention', async () => {
    await open()
    await seedConflict()
    const region = await screen.findByRole('region', { name: 'Conflicts' })
    expect(within(region).getByText('Ali Traders')).toBeInTheDocument()
    await userEvent.click(within(region).getByRole('button', { name: 'Review' }))
    const dialog = await screen.findByRole('dialog', { name: 'Resolve conflict' })
    const cityRow = within(dialog).getByText('city').closest('tr')!
    expect(within(cityRow).getByText('Mine')).toBeInTheDocument()
    expect(within(cityRow).getByText('Theirs')).toBeInTheDocument()
    expect(within(dialog).queryByText('phone')).not.toBeInTheDocument() // identical fields are not shown
    await waitFor(() => expect(within(dialog).getByText('you changed')).toBeInTheDocument())
    await waitFor(async () => expect((await authStore.db()!.emitCounts()).needsAttention).toBe(1))
  })

  it('"Keep mine" re-bases the queued edit onto the server version and releases it', async () => {
    await open()
    const id = await seedConflict()
    await userEvent.click(await screen.findByRole('button', { name: 'Review' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Keep mine' }))
    await waitFor(async () => expect((await authStore.db()!.entities.get('customers', id))!.syncState).toBe('local'))
    const [op] = await authStore.db()!.outbox.list()
    expect(op.expect).toEqual({ updatedAt: '2026-01-02T00:00:00.000Z' })
    expect((await authStore.db()!.entities.get('customers', id))!.remote).toBeUndefined()
  })

  it('"Take theirs" asks first, and only then discards the unsent change', async () => {
    await open()
    const id = await seedConflict()
    await userEvent.click(await screen.findByRole('button', { name: 'Review' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Take theirs' }))
    expect(screen.getByText(/permanently lost/)).toBeInTheDocument()
    expect(await authStore.db()!.outbox.counts()).toMatchObject({ pending: 1 }) // nothing happened yet
    await userEvent.click(screen.getByRole('button', { name: 'Yes, discard my changes' }))
    await waitFor(async () => expect((await authStore.db()!.entities.get('customers', id))!).toMatchObject({ syncState: 'server', data: { city: 'Theirs' } }))
    expect((await authStore.db()!.outbox.counts()).pending).toBe(0)
  })

  it('a record deleted on the server cannot be kept, only taken or decided later', async () => {
    await open()
    await seedConflict({ deleted: true })
    await userEvent.click(await screen.findByRole('button', { name: 'Review' }))
    expect(await screen.findByText(/deleted on the server/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Keep mine' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Decide later' }))
    expect(screen.queryByRole('dialog', { name: 'Resolve conflict' })).not.toBeInTheDocument()
  })
})
