import { useEffect, useState } from 'react'
import { apiStream } from '@/api/client'
import { useOnline } from '@/hooks/useOnline'
import { parseSseBlock, splitSse } from '@/lib/sse'
import { invalidateApi } from '@/offline/invalidate'

// With no live stream every open screen (and the menu badges) is re-read on this timer, so keep it slow: 15 s was ~40 requests a minute per user.
const POLL_WHILE_DISCONNECTED_MS = 120_000
const MAX_BACKOFF_MS = 15_000

/**
 * Listens to the server's event stream (`/realtime/stream`) and re-reads every open screen the moment something is
 * committed. The stream carries no data: values still come through the normal, scoped APIs. While the stream is down
 * (or the deployment has none, HTTP 501) it re-reads on a timer so the page never goes stale. Offline: does nothing.
 */
export function useRealtime(branchId: string | null) {
  const online = useOnline()
  const [connected, setConnected] = useState(false)
  const [lastEventAt, setLastEventAt] = useState<Date | null>(null)

  useEffect(() => {
    if (!online) { setConnected(false); return }
    const ctrl = new AbortController()
    let backoff = 1000
    const run = async () => {
      while (!ctrl.signal.aborted) {
        try {
          const res = await apiStream(`/realtime/stream${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ''}`, ctrl.signal)
          // Auth or scope problems do not fix themselves; 501: no live stream on this deployment (the timer below covers it).
          if (res.status === 401 || res.status === 403 || res.status === 501) return
          if (!res.ok || !res.body) throw new Error(`Stream failed (${res.status})`)
          setConnected(true); backoff = 1000
          invalidateApi() // whatever changed while we were disconnected
          const reader = res.body.getReader()
          const decoder = new TextDecoder()
          let buffer = ''
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            const parts = splitSse(buffer + decoder.decode(value, { stream: true }))
            buffer = parts.rest
            for (const block of parts.blocks) {
              if (parseSseBlock(block).event !== 'change') continue
              invalidateApi(); setLastEventAt(new Date())
            }
          }
        } catch {
          if (ctrl.signal.aborted) return
        }
        setConnected(false)
        await new Promise((r) => setTimeout(r, backoff))
        backoff = Math.min(backoff * 2, MAX_BACKOFF_MS)
      }
    }
    void run()
    return () => ctrl.abort()
  }, [branchId, online])

  // Back in the foreground (or the network is back): re-read now instead of waiting for the next event or timer.
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') invalidateApi() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', invalidateApi)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', invalidateApi)
    }
  }, [])

  useEffect(() => {
    if (connected || !online) return
    const id = setInterval(() => { if (document.visibilityState === 'visible') invalidateApi() }, POLL_WHILE_DISCONNECTED_MS)
    return () => clearInterval(id)
  }, [connected, online])

  return { connected, lastEventAt }
}
