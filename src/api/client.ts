export const API_BASE: string = import.meta.env.VITE_API_BASE ?? '/api'

export class ApiError extends Error {
  /** HTTP status, or 0 when the server could not be reached at all. */
  readonly status: number
  readonly body: unknown
  /** Raw Retry-After header, when the server sent one. */
  readonly retryAfter?: string
  constructor(status: number, message: string, body?: unknown, retryAfter?: string | null) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.body = body
    if (retryAfter) this.retryAfter = retryAfter
  }
  get isNetwork() {
    return this.status === 0
  }
}

/** The session store registers these so the client never imports it (no cycle). */
type Hooks = {
  getToken: () => string | null
  /** Branch header value for admins only ('all' or a branch id); null = send nothing. */
  getBranchHeader: () => string | null
  onUnauthorized: () => void
}
let hooks: Hooks = { getToken: () => null, getBranchHeader: () => null, onUnauthorized: () => {} }
export function setApiHooks(next: Hooks) {
  hooks = next
}

type Options = {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  body?: unknown
  signal?: AbortSignal
  /** Use this token instead of the stored one (login → /auth/me before the session exists). */
  token?: string
  /** Skip the Authorization header (login). */
  anonymous?: boolean
  /** Extra request headers (e.g. Idempotency-Key). Cannot override Authorization. */
  headers?: Record<string, string>
  /**
   * Branch header override: undefined = current selection (default), null = send none, string = send this.
   * A replayed request uses the branch that was selected when it was made, not whatever is selected later.
   */
  branch?: string | null
}

function messageOf(body: unknown, fallback: string): string {
  if (body && typeof body === 'object' && 'message' in body) {
    const m = (body as { message: unknown }).message
    if (Array.isArray(m)) return m.join('; ')
    if (typeof m === 'string') return m
  }
  return fallback
}

/** Identical GETs made at the same moment (a screen opening while the background download fetches the same list) share one request. */
const inFlight = new Map<string, Promise<unknown>>()

export function apiFetch<T>(path: string, opts: Options = {}): Promise<T> {
  if ((opts.method ?? 'GET') !== 'GET' || opts.signal) return send<T>(path, opts)
  const branch = opts.branch === undefined ? hooks.getBranchHeader() : opts.branch
  const key = `${opts.token ?? hooks.getToken() ?? ''}|${opts.anonymous ? 'anon' : ''}|${branch ?? ''}|${path}`
  const hit = inFlight.get(key)
  if (hit) return hit as Promise<T>
  const p = send<T>(path, opts).finally(() => inFlight.delete(key))
  inFlight.set(key, p)
  return p
}

async function send<T>(path: string, opts: Options): Promise<T> {
  const method = opts.method ?? 'GET'
  const headers: Record<string, string> = { Accept: 'application/json', ...opts.headers }
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json'

  const token = opts.anonymous ? null : (opts.token ?? hooks.getToken())
  if (token) headers.Authorization = `Bearer ${token}`
  // Mirrors the web app: branch header on everything except POST (POST bodies carry their own branchId).
  const branch = opts.branch === undefined ? hooks.getBranchHeader() : opts.branch
  if (token && branch && method !== 'POST') headers['X-Branch-Id'] = branch

  let res: Response
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: opts.signal,
    })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e
    throw new ApiError(0, 'Cannot reach the server')
  }

  const text = await res.text()
  let body: unknown = undefined
  if (text) {
    try {
      body = JSON.parse(text)
    } catch {
      body = text
    }
  }

  if (!res.ok) {
    // A 401 on an authenticated call means the session is no longer valid. Local data is kept.
    if (res.status === 401 && token && !opts.token) hooks.onUnauthorized()
    throw new ApiError(res.status, messageOf(body, res.statusText || `HTTP ${res.status}`), body, res.headers.get('Retry-After'))
  }
  return body as T
}

/** Opens a server-sent event stream with the bearer header (EventSource cannot send one). The caller reads `res.body`. */
export async function apiStream(path: string, signal: AbortSignal): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'text/event-stream' }
  const token = hooks.getToken()
  if (token) headers.Authorization = `Bearer ${token}`
  return fetch(`${API_BASE}${path}`, { headers, signal })
}

/** GET a binary document (PDF, export). Online only; throws ApiError like apiFetch. */
export async function apiBlob(path: string, opts: { signal?: AbortSignal } = {}): Promise<Blob> {
  const headers: Record<string, string> = {}
  const token = hooks.getToken()
  if (token) headers.Authorization = `Bearer ${token}`
  const branch = hooks.getBranchHeader()
  if (token && branch) headers['X-Branch-Id'] = branch
  let res: Response
  try {
    res = await fetch(`${API_BASE}${path}`, { headers, signal: opts.signal })
  } catch {
    throw new ApiError(0, 'Cannot reach the server')
  }
  if (!res.ok) {
    if (res.status === 401 && token) hooks.onUnauthorized()
    let message = res.statusText || `HTTP ${res.status}`
    try {
      message = messageOf(await res.json(), message)
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, message)
  }
  return res.blob()
}
