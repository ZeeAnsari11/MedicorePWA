import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { vi } from 'vitest'
import { routes } from './routes'
import { syncStatusStore } from '@/stores/sync-status'
import { resetDevice } from '@/test/db'
import { signInAs } from '@/test/sign-in'

const ALL = ['dashboard:read', 'sales:read', 'sales:create', 'inventory:read', 'customers:read']

async function renderAt(path: string, permissions = ALL) {
  await signInAs(permissions)
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  return render(<RouterProvider router={router} />)
}

function setOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { value, configurable: true })
  act(() => {
    window.dispatchEvent(new Event(value ? 'online' : 'offline'))
  })
}

beforeEach(async () => {
  await resetDevice()
  setOnline(true)
  document.documentElement.classList.remove('dark')
})

describe('F2 app shell', () => {
  it('navigates between primary tabs', async () => {
    await renderAt('/')
    const nav = screen.getByRole('navigation', { name: 'Primary' })
    expect(within(nav).getAllByRole('link')).toHaveLength(4)
    await userEvent.click(within(nav).getByRole('link', { name: 'Sales' }))
    expect(screen.getByRole('heading', { name: 'Sales' })).toBeInTheDocument()
    expect(within(nav).getByRole('link', { name: 'Sales' })).toHaveAttribute('aria-current', 'page')
  })

  it('shows a not-found page for unknown routes', async () => {
    await renderAt('/nope')
    expect(screen.getByText('Page not found')).toBeInTheDocument()
  })

  it('reflects online/offline changes live', async () => {
    await renderAt('/')
    expect(screen.getByTestId('conn-chip')).toHaveTextContent('Online')
    setOnline(false)
    expect(screen.getByTestId('conn-chip')).toHaveTextContent('Offline')
    setOnline(true)
    expect(screen.getByTestId('conn-chip')).toHaveTextContent('Online')
  })

  it('shows unconfirmed/needs-attention counts only when there is something to report', async () => {
    await renderAt('/')
    expect(screen.queryByTestId('sync-chip')).not.toBeInTheDocument()
    act(() => syncStatusStore.set({ pending: 3 }))
    expect(screen.getByTestId('sync-chip')).toHaveTextContent('3 not confirmed')
    act(() => syncStatusStore.set({ needsAttention: 1 }))
    expect(screen.getByTestId('sync-chip')).toHaveTextContent('1 need attention')
    act(() => syncStatusStore.set({ pending: 0, needsAttention: 0 }))
    expect(screen.queryByTestId('sync-chip')).not.toBeInTheDocument()
  })

  it('persists the theme preference and applies the dark class', async () => {
    await renderAt('/more')
    await userEvent.click(screen.getByRole('radio', { name: 'dark' }))
    expect(document.documentElement).toHaveClass('dark')
    expect(localStorage.getItem('medicore.theme')).toBe('dark')
    await userEvent.click(screen.getByRole('radio', { name: 'light' }))
    expect(document.documentElement).not.toHaveClass('dark')
  })

  it('still works when localStorage throws', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    await renderAt('/more')
    await userEvent.click(screen.getByRole('radio', { name: 'dark' }))
    expect(document.documentElement).toHaveClass('dark')
    vi.restoreAllMocks()
  })

  it('reports API reachability in diagnostics', async () => {
    await renderAt('/more')
    expect(await screen.findByText(/API: reachable/)).toBeInTheDocument()
  })
})
