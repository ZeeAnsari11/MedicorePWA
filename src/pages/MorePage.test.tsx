import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { vi } from 'vitest'
import { routes } from '@/app/routes'
import { authStore } from '@/auth/auth-store'
import { makeOp, resetDevice } from '@/test/db'
import { signInAs } from '@/test/sign-in'

function stubStorage(s: { usage: number; quota: number; persisted: boolean }) {
  const persist = vi.fn().mockResolvedValue(true)
  Object.defineProperty(navigator, 'storage', {
    configurable: true,
    value: { estimate: async () => ({ usage: s.usage, quota: s.quota }), persisted: async () => s.persisted, persist },
  })
  return persist
}

async function open() {
  await signInAs(['dashboard:read'])
  const router = createMemoryRouter(routes, { initialEntries: ['/more'] })
  render(<RouterProvider router={router} />)
}

beforeEach(resetDevice)
afterEach(() => {
  Reflect.deleteProperty(navigator, 'storage')
})

describe('device storage card', () => {
  it('shows usage and stays quiet when there is plenty of room', async () => {
    stubStorage({ usage: 10 * 1024 * 1024, quota: 1024 * 1024 * 1024, persisted: true })
    await open()
    const card = await screen.findByTestId('storage-card')
    expect(card).toHaveTextContent('10 MB used of 1.0 GB')
    expect(card).toHaveTextContent('Protected from automatic clean-up')
    expect(screen.queryByRole('button', { name: /Keep my data/ })).not.toBeInTheDocument()
  })

  it('warns near the limit and offers persistence when not protected', async () => {
    const persist = stubStorage({ usage: 95, quota: 100, persisted: false })
    await open()
    expect(await screen.findByText(/Storage is almost full/)).toBeInTheDocument()
    expect(screen.getByText(/Nothing has been deleted/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Keep my data/ }))
    expect(persist).toHaveBeenCalled()
  })

  it('escalates when unconfirmed changes sit on unprotected storage', async () => {
    stubStorage({ usage: 10, quota: 100, persisted: false })
    await open()
    await act(async () => {
      await authStore.db()!.outbox.add(makeOp())
    })
    expect(await screen.findByText(/unconfirmed changes and storage is not protected/)).toBeInTheDocument()
  })

  it('renders nothing when the browser has no storage API', async () => {
    await open()
    expect(screen.queryByTestId('storage-card')).not.toBeInTheDocument()
  })
})
