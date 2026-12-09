export type BackoffOpts = { baseMs?: number; capMs?: number; rng?: () => number }

export const BACKOFF_BASE_MS = 2_000
export const BACKOFF_CAP_MS = 5 * 60_000
/** After this many failed attempts the op is shown under "needs attention" (it is still retried, never dropped). */
export const ATTENTION_ATTEMPTS = 8

/** Exponential backoff with "equal jitter": half fixed, half random, so retries spread out but still grow. */
export function backoffDelay(attempts: number, { baseMs = BACKOFF_BASE_MS, capMs = BACKOFF_CAP_MS, rng = Math.random }: BackoffOpts = {}): number {
  const ceiling = Math.min(capMs, baseMs * 2 ** Math.max(0, attempts))
  return Math.floor(ceiling / 2 + rng() * (ceiling / 2))
}
