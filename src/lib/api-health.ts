const API_BASE = import.meta.env.VITE_API_BASE ?? '/api'

export type ApiHealth = { ok: true; mongo?: string } | { ok: false; reason: string }

/** Probes the existing Medicore API through the dev/preview proxy. */
export async function checkApiHealth(signal?: AbortSignal): Promise<ApiHealth> {
  try {
    const res = await fetch(`${API_BASE}/health`, { signal })
    if (!res.ok) return { ok: false, reason: `HTTP ${res.status}` }
    const body = (await res.json()) as { mongo?: string }
    return { ok: true, mongo: body.mongo }
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : 'network error' }
  }
}
