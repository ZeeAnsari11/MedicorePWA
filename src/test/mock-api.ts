import { vi } from 'vitest'
import { derivePinRecord, type ServerPin } from '@/auth/pin'

type Req = { path: string; method: string; body: unknown; headers: Headers; query: URLSearchParams }
type Reply = { status?: number; body?: unknown; headers?: Record<string, string> }
type Handler = Reply | ((req: Req) => Reply | Promise<Reply>)

export type MockApi = { calls: Req[]; last: (key: string) => Req | undefined }

/** Routes keyed "METHOD /path" (path relative to the API base). Unknown routes fail the test loudly. */
export function mockApi(routes: Record<string, Handler>): MockApi {
  const calls: Req[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(String(input), 'http://api.test')
      const path = url.pathname.replace(/^\/api/, '')
      const method = init?.method ?? 'GET'
      const req: Req = {
        path,
        method,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        headers: new Headers(init?.headers),
        query: url.searchParams,
      }
      calls.push(req)
      const h = routes[`${method} ${path}`]
      if (!h) throw new Error(`mockApi: no handler for ${method} ${path}`)
      const reply = typeof h === 'function' ? await h(req) : h
      return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
        status: reply.status ?? 200,
        headers: { 'Content-Type': 'application/json', ...reply.headers },
      })
    }),
  )
  return { calls, last: (key) => calls.filter((c) => `${c.method} ${c.path}` === key).at(-1) }
}

export const meBody = (over: Record<string, unknown> = {}) => ({
  userId: 'u1',
  tenantId: 't1',
  username: 'cashier1',
  tenantRole: 'TENANT_USER',
  branchId: 'b1',
  fullName: 'Cash Ier',
  permissions: ['dashboard:read', 'sales:read', 'sales:create', 'customers:read'],
  ...over,
})

export const loginBody = (user: Record<string, unknown> = {}) => ({
  accessToken: 'token-abc',
  user: { userId: 'u1', tenantId: 't1', username: 'cashier1', tenantRole: 'TENANT_USER', branchId: 'b1', ...user },
})

let serverPin: ServerPin | undefined
/** Forgets the PIN the test server holds (each test starts without one). */
export const resetPinServer = () => { serverPin = undefined }

/** A server that keeps one PIN for the account (GET/PUT/DELETE /auth/pin), as the real API does. */
export function pinRoutes(): Record<string, Handler> {
  return {
    'GET /auth/pin': () => ({ body: serverPin ? { configured: true, record: serverPin } : { configured: false } }),
    'PUT /auth/pin': async (req) => {
      serverPin = await derivePinRecord((req.body as { pin: string }).pin)
      return { body: { configured: true, record: serverPin } }
    },
    'DELETE /auth/pin': () => ((serverPin = undefined), { body: { configured: false } }),
  }
}
