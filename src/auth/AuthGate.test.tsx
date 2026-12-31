import { act, render, screen, within } from '@testing-library/react'
import { vi } from 'vitest'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { routes } from '@/app/routes'
import { loginBody, meBody, mockApi, pinRoutes } from '@/test/mock-api'
import { makeOp, resetDevice } from '@/test/db'
import { authStore } from './auth-store'

const routesFor = (permissions: string[], extra: Record<string, never> = {}) => ({
  ...pinRoutes(),
  'POST /auth/login': { body: loginBody() },
  'GET /auth/me': { body: meBody({ permissions }) },
  'GET /branches': { body: [] },
  'GET /health': { body: { status: 'ok', mongo: 'connected' } },
  ...extra,
})

function mount(path = '/') {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(<RouterProvider router={router} />)
  return router
}

async function signIn(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Username'), 'cashier1')
  await user.type(screen.getByLabelText('Password'), 'pw')
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
}

beforeEach(async () => {
  await resetDevice()
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
})

describe('auth flows', () => {
  it('login → PIN setup → app, then restart → lock → unlock offline → re-auth as same user', async () => {
    const user = userEvent.setup()
    mockApi(routesFor(['dashboard:read', 'sales:read']))
    mount()

    await signIn(user)
    expect(await screen.findByRole('heading', { name: 'Set a lock PIN' })).toBeInTheDocument()
    await user.type(screen.getByLabelText('New PIN (4–12 digits)'), '482915')
    await user.type(screen.getByLabelText('Confirm PIN'), '482915')
    await user.click(screen.getByRole('button', { name: 'Save PIN' }))
    expect(await screen.findByRole('navigation', { name: 'Primary' })).toBeInTheDocument()

    // app restart: token is gone, PIN screen appears
    await act(async () => {
      await authStore.init()
    })
    expect(await screen.findByRole('heading', { name: 'Locked' })).toBeInTheDocument()

    await user.type(screen.getByLabelText('PIN'), '000123')
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    expect(await screen.findByText(/Wrong PIN/)).toBeInTheDocument()

    await user.type(screen.getByLabelText('PIN'), '482915')
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    // unlocked from saved data, no token: limited mode with a way to sign in again
    expect(await screen.findByText(/Working from saved data/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('heading', { name: 'Sign in to sync' })).toBeInTheDocument()
    expect(screen.getByLabelText('Username')).toHaveAttribute('readonly')
  })

  it('Forgot PIN: sign in with the password, then choose a new PIN that unlocks', async () => {
    const user = userEvent.setup()
    mockApi(routesFor(['dashboard:read', 'sales:read']))
    mount()
    await signIn(user)
    await user.type(await screen.findByLabelText('New PIN (4–12 digits)'), '482915')
    await user.type(screen.getByLabelText('Confirm PIN'), '482915')
    await user.click(screen.getByRole('button', { name: 'Save PIN' }))
    await screen.findByRole('navigation', { name: 'Primary' })
    await act(async () => {
      await authStore.init()
    })
    await user.click(await screen.findByRole('button', { name: 'Forgot PIN? Reset it' }))
    await user.type(await screen.findByLabelText('Password'), 'pw')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('heading', { name: 'Set a lock PIN' })).toBeInTheDocument()
    await user.type(screen.getByLabelText('New PIN (4–12 digits)'), '7351')
    await user.type(screen.getByLabelText('Confirm PIN'), '7351')
    await user.click(screen.getByRole('button', { name: 'Save PIN' }))
    await screen.findByRole('navigation', { name: 'Primary' })
    await act(async () => {
      authStore.lock()
    })
    await user.type(await screen.findByLabelText('PIN'), '482915')
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    expect(await screen.findByText(/Wrong PIN/)).toBeInTheDocument()
    await user.type(screen.getByLabelText('PIN'), '7351')
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    expect(await screen.findByRole('navigation', { name: 'Primary' })).toBeInTheDocument()
  })

  it('a PIN set on the web app is the same PIN here: no setup screen, and it unlocks the device', async () => {
    const user = userEvent.setup()
    mockApi(routesFor(['dashboard:read', 'sales:read']))
    await fetch('/api/auth/pin', { method: 'PUT', body: JSON.stringify({ pin: '7351' }) }) // set from the web app
    mount()
    await signIn(user)
    expect(await screen.findByRole('navigation', { name: 'Primary' })).toBeInTheDocument()
    await act(async () => {
      await authStore.init()
    })
    await user.type(await screen.findByLabelText('PIN'), '7351')
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    expect(await screen.findByText(/Working from saved data/)).toBeInTheDocument()
  })

  it('shows a clear message for wrong credentials', async () => {
    const user = userEvent.setup()
    mockApi({ ...routesFor([]), 'POST /auth/login': { status: 401, body: { message: 'x' } } })
    mount()
    await signIn(user)
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid username or password')
  })

  it('reveals the organization field after a 409', async () => {
    const user = userEvent.setup()
    mockApi({ ...routesFor([]), 'POST /auth/login': { status: 409, body: { message: 'Enter your organization code' } } })
    mount()
    await signIn(user)
    expect(await screen.findByLabelText('Organization code')).toBeInTheDocument()
  })

  it('disables sign-in and explains when offline', () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
    mockApi(routesFor([]))
    mount()
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeDisabled()
    expect(screen.getByText(/You are offline/)).toBeInTheDocument()
  })
})

describe('permission-driven navigation', () => {
  async function enter(permissions: string[], path = '/') {
    const user = userEvent.setup()
    mockApi(routesFor(permissions))
    const router = mount(path)
    await signIn(user)
    await user.click(await screen.findByRole('button', { name: 'Skip for now' }))
    await screen.findByRole('navigation', { name: 'Primary' })
    return { router, user }
  }

  it('hides tabs the user cannot open', async () => {
    await enter(['dashboard:read', 'sales:read'])
    const nav = screen.getByRole('navigation', { name: 'Primary' })
    expect(within(nav).getByRole('link', { name: 'Sales' })).toBeInTheDocument()
    expect(within(nav).queryByRole('link', { name: 'Stock' })).not.toBeInTheDocument()
    expect(within(nav).queryByRole('link', { name: 'Customers' })).not.toBeInTheDocument()
    expect(within(nav).queryByRole('link', { name: 'Pending' })).not.toBeInTheDocument()
  })

  it('blocks a direct visit to a screen without permission', async () => {
    await enter(['dashboard:read'], '/inventory')
    expect(await screen.findByText('No access')).toBeInTheDocument()
  })

  it('sends a user without dashboard access to their first allowed screen', async () => {
    await enter(['sales:read'])
    expect(await screen.findByRole('heading', { name: 'Sales' })).toBeInTheDocument()
  })

  it('shows "No modules assigned" when the account has no read access', async () => {
    await enter(['sales:create'])
    expect(await screen.findByText('No modules assigned')).toBeInTheDocument()
  })
})

describe('sign out never silently discards unsynced work', () => {
  it('offers only "keep my data" while changes are unconfirmed', async () => {
    const user = userEvent.setup()
    mockApi(routesFor(['dashboard:read']))
    mount('/more')
    await signIn(user)
    await user.click(await screen.findByRole('button', { name: 'Skip for now' }))
    await act(async () => {
      for (let i = 0; i < 3; i++) await authStore.db()!.outbox.add(makeOp())
    })

    await user.click(await screen.findByRole('button', { name: 'Log out' }))
    const dialog = await screen.findByRole('dialog', { name: 'Sign out' })
    expect(dialog).toHaveTextContent('3 change(s)')
    expect(within(dialog).queryByRole('button', { name: /remove local data/ })).not.toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: /keep my data/ }))
    await vi.waitFor(() => expect(authStore.get().token).toBeNull())
    expect(authStore.get().record).not.toBeNull()
    expect(authStore.get().token).toBeNull()
  })

  it('offers removal only when nothing is pending', async () => {
    const user = userEvent.setup()
    mockApi(routesFor(['dashboard:read']))
    mount('/more')
    await signIn(user)
    await user.click(await screen.findByRole('button', { name: 'Skip for now' }))
    await user.click(await screen.findByRole('button', { name: 'Log out' }))
    await user.click(await screen.findByRole('button', { name: /remove local data/ }))
    await vi.waitFor(() => expect(authStore.get().record).toBeNull())
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
  })
})
