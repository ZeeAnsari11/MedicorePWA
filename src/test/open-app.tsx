import { act, render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { routes } from '@/app/routes'
import { signInAs } from './sign-in'

export const BRANCHES = [
  { id: 'b1', name: 'Main', code: 'MN', isMain: true, isActive: true },
  { id: 'b2', name: 'Second', code: 'SC', isMain: false, isActive: true },
]
type Route = (req: never) => { status?: number; body?: unknown }
export type Calls = { method: string; path: string; body: Record<string, unknown>; query: URLSearchParams }[]

/**
 * Signs in (branch user of b1 by default, or a tenant admin) with a scripted API and opens a screen.
 * `handlers` are "METHOD /path" → reply; every write is also recorded in `calls`.
 */
export async function openApp(path: string, permissions: string[], handlers: Record<string, Route | { status?: number; body?: unknown }>, opts: { admin?: boolean; heading?: string | RegExp } = {}) {
  const calls: Calls = []
  const wrapped: Record<string, Route> = {}
  for (const [k, h] of Object.entries(handlers)) {
    wrapped[k] = ((req: { method: string; path: string; body: Record<string, unknown>; query: URLSearchParams }) => {
      if (!k.startsWith('GET ')) calls.push({ method: req.method, path: req.path, body: req.body, query: req.query })
      return typeof h === 'function' ? (h as (r: unknown) => ReturnType<Route>)(req) : h
    }) as Route
  }
  await signInAs(permissions, {
    me: opts.admin ? { tenantRole: 'TENANT_SUPER_ADMIN', branchId: undefined } : undefined,
    extraRoutes: { 'GET /branches': { body: BRANCHES }, ...wrapped } as never,
  })
  const view = render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />)
  if (opts.heading) await screen.findByRole('heading', { name: opts.heading })
  return { calls, view }
}

export const setOnline = (v: boolean) => {
  Object.defineProperty(navigator, 'onLine', { value: v, configurable: true })
  act(() => void window.dispatchEvent(new Event(v ? 'online' : 'offline')))
}
