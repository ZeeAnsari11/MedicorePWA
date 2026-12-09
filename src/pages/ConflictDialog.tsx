import { useEffect, useState } from 'react'
import { authStore } from '@/auth/auth-store'
import type { EntityRow } from '@/db'
import type { SyncEngine } from '@/sync/engine'

const btn = 'rounded-lg border border-neutral-300 px-3 py-1.5 text-sm dark:border-neutral-600'
const primary = 'rounded-lg bg-teal-700 px-3 py-1.5 text-sm text-white disabled:opacity-50'

/** Fields the server computes or stamps; they are never part of a user's edit, so they are not shown as differences. */
const SYSTEM_FIELDS = new Set(['id', 'tenantId', 'branchId', 'createdAt', 'updatedAt', 'deletedAt', 'totalDue', 'advanceSeq', 'outstandingBalance'])
const show = (v: unknown) => (v === undefined || v === null || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v))

export default function ConflictDialog({ row, engine, onClose }: { row: EntityRow; engine: SyncEngine; onClose: () => void }) {
  const remote = row.remote!
  const [mine, setMine] = useState<Set<string>>(new Set())
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // Which fields the user's own queued changes touch (best effort: sealed payloads cannot be read while locked).
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const ops = (await authStore.db()!.outbox.list()).filter((o) => o.entity === row.collection && o.clientId === row.id && o.status !== 'applied')
        const keys = new Set<string>()
        for (const o of ops) if (o.payload && typeof o.payload === 'object') Object.keys(o.payload).forEach((k) => keys.add(k))
        if (live) setMine(keys)
      } catch {
        /* locked */
      }
    })()
    return () => {
      live = false
    }
  }, [row.collection, row.id])

  const keys = [...new Set([...Object.keys(row.data), ...Object.keys(remote.data)])].filter((k) => !SYSTEM_FIELDS.has(k))
  const differing = keys.filter((k) => show(row.data[k]) !== show(remote.data[k]))
  const name = String(row.data.name ?? row.id)

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      onClose()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="Resolve conflict" className="fixed inset-0 z-30 flex items-end justify-center overflow-y-auto bg-black/40 p-4 sm:items-center">
      <div className="w-full max-w-lg space-y-3 rounded-lg bg-white p-4 dark:bg-neutral-900">
        <h2 className="text-lg font-semibold">{name}: the server has a different version</h2>
        {remote.deleted ? (
          <p className="text-sm">This record was deleted on the server after your changes were made.</p>
        ) : (
          <>
            <p className="text-sm text-neutral-500">
              Another device or user changed this record. “Keep mine” sends only the fields you changed; their other changes stay.
            </p>
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="text-neutral-500">
                  <th className="py-1 pr-2 font-medium">Field</th>
                  <th className="py-1 pr-2 font-medium">Yours</th>
                  <th className="py-1 font-medium">Theirs</th>
                </tr>
              </thead>
              <tbody>
                {differing.length === 0 && (
                  <tr>
                    <td colSpan={3} className="py-1">No visible field differs.</td>
                  </tr>
                )}
                {differing.map((k) => (
                  <tr key={k} className="border-t border-neutral-200 dark:border-neutral-800">
                    <td className="py-1 pr-2">
                      {k}
                      {mine.has(k) && <span className="ml-1 rounded bg-teal-100 px-1 text-xs text-teal-800 dark:bg-teal-900/40 dark:text-teal-200">you changed</span>}
                    </td>
                    <td className="py-1 pr-2">{show(row.data[k])}</td>
                    <td className="py-1">{show(remote.data[k])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        {confirming ? (
          <div className="space-y-2">
            <p className="text-sm">Your unsent changes to this record will be permanently lost and replaced by the server version.</p>
            <div className="flex justify-end gap-2">
              <button className={btn} onClick={() => setConfirming(false)}>Back</button>
              <button className="rounded-lg bg-red-700 px-3 py-1.5 text-sm text-white" disabled={busy} onClick={() => run(() => engine.takeTheirs(row.collection, row.id, { confirmed: true }))}>
                Yes, discard my changes
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap justify-end gap-2">
            <button className={btn} onClick={onClose}>Decide later</button>
            <button className={btn} disabled={busy} onClick={() => setConfirming(true)}>Take theirs</button>
            <button className={primary} disabled={busy || remote.deleted} onClick={() => run(() => engine.keepMine(row.collection, row.id))}>
              Keep mine
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
