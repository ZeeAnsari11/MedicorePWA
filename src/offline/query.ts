import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, apiFetch } from '@/api/client'
import { authStore, useAuth } from '@/auth/auth-store'
import { useOnline } from '@/hooks/useOnline'
import { currentScope } from '@/sync/runtime'
import { cacheKey, readCache, withQuery, writeCache } from './cache'
import { useDataVersion } from './invalidate'

export type ApiQuery<T> = {
  data: T | undefined
  loading: boolean
  /** A real server refusal (403, 404, 5xx…). Being offline is NOT an error: cached data is shown instead. */
  error: ApiError | null
  /** The data on screen came from the device, not from the server just now. */
  fromCache: boolean
  /** When the data on screen was last confirmed by the server. */
  cachedAt: number | undefined
  refresh: () => Promise<void>
}

type Params = Record<string, string | number | boolean | undefined | null>

/**
 * GET an existing endpoint with the web app's own path and query. Shows the last good copy immediately (also offline),
 * then refreshes from the server when online and whenever data changes (write, finished sync, reconnect).
 * Pass `path = null` to disable.
 */
export type QueryOptions<T> = {
  /** Read another branch than the selected one (a form's own branch field): sent as X-Branch-Id and cached separately. */
  branch?: string | null
  /** Used offline when nothing was saved for this exact request (e.g. derive it from a bigger saved list). */
  fallback?: (db: NonNullable<ReturnType<typeof authStore.db>>) => Promise<T | undefined>
}

export function useApiQuery<T>(path: string | null, params?: Params, opts: QueryOptions<T> = {}): ApiQuery<T> {
  useAuth() // re-run when the selected branch (or the account) changes
  const online = useOnline()
  const version = useDataVersion()
  const [state, setState] = useState<{ data?: T; fromCache: boolean; cachedAt?: number; error: ApiError | null; loading: boolean }>({
    fromCache: false,
    error: null,
    loading: !!path,
  })
  const seq = useRef(0)
  const paramsKey = JSON.stringify(params ?? {})
  const scope = opts.branch === undefined ? currentScope() : (opts.branch ?? 'all')
  const [tick, setTick] = useState(0)

  useEffect(() => {
    const db = authStore.db()
    if (!path || !db) return // disabled: the hook reports "nothing to show" below
    const mine = ++seq.current
    const key = cacheKey(scope, path, params)
    const url = withQuery(path, params)
    let cancelled = false

    void (async () => {
      let cached = await readCache<T>(db, key).catch(() => undefined)
      if (!cached && !online && opts.fallback) {
        const derived = await opts.fallback(db).catch(() => undefined)
        if (derived !== undefined) cached = { body: derived, cachedAt: Date.now() }
      }
      if (cancelled || mine !== seq.current) return
      if (cached) setState((s) => ({ ...s, data: cached.body, cachedAt: cached.cachedAt, fromCache: true, loading: online }))
      else setState((s) => ({ ...s, loading: online }))
      if (!online) {
        setState((s) => ({ ...s, loading: false }))
        return
      }
      try {
        const body = await apiFetch<T>(url, { branch: opts.branch })
        if (cancelled || mine !== seq.current) return
        const now = Date.now()
        setState({ data: body, fromCache: false, cachedAt: now, error: null, loading: false })
        void writeCache(db, key, body, now)
      } catch (e) {
        if (cancelled || mine !== seq.current) return
        const err = e instanceof ApiError ? e : new ApiError(0, (e as Error).message)
        // Unreachable server: keep showing the saved copy, not an error screen.
        setState((s) => ({ ...s, loading: false, error: err.isNetwork ? null : err }))
      }
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, paramsKey, scope, online, version, tick, opts.branch])

  const refresh = useCallback(async () => setTick((t) => t + 1), [])
  if (!path || !authStore.db()) return { data: undefined, loading: false, error: null, fromCache: false, cachedAt: undefined, refresh }
  return { data: state.data, loading: state.loading, error: state.error, fromCache: state.fromCache, cachedAt: state.cachedAt, refresh }
}

/** "Last updated 5 min ago" style text for a cache timestamp. */
export function ageLabel(at: number | undefined, now = Date.now()): string {
  if (at === undefined) return ''
  const m = Math.round((now - at) / 60_000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`
}

/**
 * Saves the next page of a paged list on the device as soon as the current one is shown, so Next opens instantly
 * (and offline). Failures are ignored: the screen loads the page itself when asked.
 */
export function usePrefetchNextPage(path: string, params: Params, page: number, pageSize: number, total: number | undefined) {
  const online = useOnline()
  const paramsKey = JSON.stringify(params)
  useEffect(() => {
    const db = authStore.db()
    if (!db || !online || total === undefined || page * pageSize >= total) return
    const next = { ...params, page: page + 1 }
    void apiFetch<unknown>(withQuery(path, next))
      .then((body) => writeCache(db, cacheKey(currentScope(), path, next), body))
      .catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, paramsKey, page, pageSize, total, online])
}
