import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { routes } from '@/app/routes'
import { resetDevice } from '@/test/db'
import { signInAs } from '@/test/sign-in'

beforeEach(resetDevice)

const user = { id: 'u9', username: 'ali.hamza', fullName: 'Ali Hamza', city: 'Lahore', address: 'Street 1', status: 'ACTIVE', tenantRole: 'TENANT_USER', roleId: null, branchId: 'b1', createdAt: '2026-01-01' }

async function open(me: Record<string, unknown>) {
  const api = await signInAs(['users:read', 'users:update'], {
    me,
    extraRoutes: {
      'GET /users': { body: [user] },
      'GET /roles': { body: [] },
      'POST /users/u9/reset-password': { body: { ...user, temporaryPassword: 'Xk3!newPass' } },
    },
  })
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/administration/users'] })} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Edit' }))
  return api
}

describe('Reset a user password', () => {
  it('an admin resets it, the new password is shown once with Copy, and the typed password is sent', async () => {
    const api = await open({ tenantRole: 'TENANT_SUPER_ADMIN' })
    await userEvent.type(await screen.findByLabelText('New password'), 'secret123')
    await userEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect(await screen.findByLabelText('New password result')).toHaveValue('Xk3!newPass')
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument()
    expect(api.calls.find((c) => c.path === '/users/u9/reset-password')?.body).toEqual({ password: 'secret123' })
  })

  it('left blank it asks the server to generate one', async () => {
    const api = await open({ tenantRole: 'TENANT_SUPER_ADMIN' })
    await userEvent.click(await screen.findByRole('button', { name: 'Reset' }))
    expect(await screen.findByLabelText('New password result')).toBeInTheDocument()
    expect(api.calls.find((c) => c.path === '/users/u9/reset-password')?.body).toEqual({})
  })

  it('a user who is not an admin never sees the section', async () => {
    await open({})
    await screen.findByText('Edit User')
    expect(screen.queryByText('Reset password')).not.toBeInTheDocument()
  })
})
