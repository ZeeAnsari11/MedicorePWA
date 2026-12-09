import { act } from '@testing-library/react'
import { authStore } from '@/auth/auth-store'
import { loginBody, meBody, mockApi, type MockApi } from './mock-api'

/** Signs in through the real login flow against a mocked API and skips PIN setup. */
export async function signInAs(
  permissions: string[],
  opts: { me?: Record<string, unknown>; extraRoutes?: Parameters<typeof mockApi>[0] } = {},
): Promise<MockApi> {
  const api = mockApi({
    'POST /auth/login': { body: loginBody(opts.me) },
    'GET /auth/me': { body: meBody({ permissions, ...opts.me }) },
    'GET /branches': { body: [] },
    'GET /health': { body: { status: 'ok', mongo: 'connected' } },
    ...opts.extraRoutes,
  })
  await act(async () => {
    await authStore.login({ username: 'cashier1', password: 'pw' })
    authStore.deferPinSetup()
  })
  return api
}
