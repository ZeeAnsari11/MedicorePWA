import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { authStore } from '@/auth/auth-store'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States'
import type { EntityRow, OpMeta } from '@/db'
import ConflictDialog from './ConflictDialog'
import { ATTENTION_ATTEMPTS } from '@/sync/backoff'
import { useSyncEngine } from '@/sync/runtime'
import { useOnline } from '@/hooks/useOnline'
import { useSyncStatus } from '@/stores/sync-status'

const card = 'rounded-lg border border-neutral-300 p-3 text-sm dark:border-neutral-700'
const btn = 'rounded-lg border border-neutral-300 px-3 py-1.5 text-sm dark:border-neutral-600'
const primary = 'rounded-lg bg-teal-700 px-3 py-1.5 text-sm text-white disabled:opacity-50'

const LABEL: Record<OpMeta['status'], string> = {
  pending: 'Waiting to send',
  inflight: 'Sending…',
  applied: 'Confirmed',
  rejected: 'Rejected by server',
  blocked: 'Blocked',
  failed_retryable: 'Will retry',
}

type Group = 'attention' | 'waiting' | 'done'
function groupOf(o: OpMeta): Group {
  if (o.status === 'applied') return 'done'
  if (o.status === 'rejected' || o.status === 'blocked' || (o.status === 'failed_retryable' && o.attempts >= ATTENTION_ATTEMPTS)) return 'attention'
  return 'waiting'
}

function when(t?: number) {
  return t ? new Date(t).toLocaleTimeString() : ''
}

export default function SyncCenterPage() {
  const engine = useSyncEngine()
  const db = authStore.db()
  const online = useOnline()
  const { syncing, lastSyncedAt } = useSyncStatus()
  const ops = useLiveQuery(() => (db ? db.outbox.index() : []), [db])
  const conflicts = useLiveQuery(() => (db ? db.entities.conflicts().catch(() => [] as EntityRow[]) : []), [db])
  const [resolving, setResolving] = useState<EntityRow | null>(null)
  const [editing, setEditing] = useState<OpMeta | null>(null)
  const [discarding, setDiscarding] = useState<OpMeta | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)

  const run = async (fn: () => Promise<unknown>) => {
    setMessage(null)
    try {
      await fn()
    } catch (e) {
      setMessage((e as Error).message)
    }
  }

  if (!db) return <ErrorState title="No account is open" />
  if (!ops) return <LoadingState label="Loading changes…" />

  const sorted = [...ops].sort((a, b) => a.createdAt - b.createdAt)
  const groups: Record<Group, OpMeta[]> = { attention: [], waiting: [], done: [] }
  for (const o of sorted) groups[groupOf(o)].push(o)
  const unconfirmed = groups.attention.length + groups.waiting.length

  const section = (title: string, list: OpMeta[], g: Group) =>
    list.length > 0 && (
      <section aria-label={title}>
        <h2 className="mb-2 text-sm font-medium text-neutral-500">
          {title} ({list.length})
        </h2>
        <ul className="space-y-2">
          {list.map((o) => (
            <li key={o.opId} className={card} data-testid={`op-${o.opId}`}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-medium">{o.type}</p>
                  <p className="text-neutral-500">
                    {LABEL[o.status]}
                    {o.attempts > 0 && ` · ${o.attempts} attempt${o.attempts === 1 ? '' : 's'}`}
                    {o.status === 'failed_retryable' && o.nextAttemptAt && ` · next try ${when(o.nextAttemptAt)}`}
                  </p>
                </div>
                <span className="text-xs text-neutral-500">{when(o.createdAt)}</span>
              </div>
              {o.lastError && <p className="mt-1 text-red-600 dark:text-red-400">{o.lastError.message}</p>}
              {g !== 'done' && o.status !== 'inflight' && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {(o.status === 'rejected' || o.status === 'failed_retryable') && (
                    <button className={btn} onClick={() => run(async () => { await engine?.retryOp(o.opId); void engine?.syncNow() })}>
                      Retry
                    </button>
                  )}
                  <button className={btn} onClick={() => setEditing(o)}>Edit</button>
                  <button className={`${btn} text-red-700 dark:text-red-400`} onClick={() => setDiscarding(o)}>Discard</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>
    )

  return (
    <section className="space-y-6">
      <h1 className="text-xl font-semibold">Sync center</h1>

      <div className={`${card} space-y-2`}>
        <p>
          {unconfirmed === 0 ? 'Everything on this device is confirmed.' : `${unconfirmed} change${unconfirmed === 1 ? '' : 's'} not confirmed yet.`}
        </p>
        <p className="text-neutral-500">
          {online ? 'Online' : 'Offline'}
          {syncing && ' · Syncing…'}
          {lastSyncedAt && ` · Last synced ${when(lastSyncedAt)}`}
        </p>
        {!engine && <p className="text-neutral-500">Sync is paused. Changes are kept on this device.</p>}
        <button
          className={primary}
          disabled={!engine || syncing}
          onClick={() => run(async () => {
            const r = await engine!.syncNow()
            setResult(r.status === 'no_transport' ? 'The server connection is not set up yet. Your changes are safe on this device.' : `Sync finished: ${r.status}`)
          })}
        >
          Sync now
        </button>
        {result && <p role="status" className="text-neutral-500">{result}</p>}
        {message && <p role="alert" className="text-red-600 dark:text-red-400">{message}</p>}
      </div>

      {ops.length === 0 && <EmptyState title="No changes waiting" hint="Changes you make offline will show up here." />}
      {conflicts && conflicts.length > 0 && (
        <section aria-label="Conflicts">
          <h2 className="mb-2 text-sm font-medium text-neutral-500">Conflicts ({conflicts.length})</h2>
          <ul className="space-y-2">
            {conflicts.map((r) => (
              <li key={`${r.collection}|${r.id}`} className={card} data-testid={`conflict-${r.id}`}>
                <p className="font-medium">{String(r.data.name ?? r.id)}</p>
                <p className="text-neutral-500">
                  {r.remote?.deleted ? 'Deleted on the server' : 'Changed on the server'} while you have unsent changes. Nothing is sent for this record until you choose.
                </p>
                <button className={`${btn} mt-2`} onClick={() => setResolving(r)}>Review</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {section('Needs attention', groups.attention, 'attention')}
      {section('Waiting to send', groups.waiting, 'waiting')}
      {section('Confirmed', groups.done.slice(-20).reverse(), 'done')}

      {resolving && engine && <ConflictDialog row={resolving} engine={engine} onClose={() => setResolving(null)} />}

      {editing && engine && (
        <EditDialog
          op={editing}
          onClose={() => setEditing(null)}
          onSave={async (payload) => {
            await engine.editOp(editing.opId, { payload })
            void engine.syncNow()
          }}
        />
      )}

      {discarding && engine && (
        <div role="dialog" aria-modal="true" aria-label="Discard change" className="fixed inset-0 z-30 flex items-end justify-center bg-black/40 p-4 sm:items-center">
          <div className="w-full max-w-md space-y-3 rounded-lg bg-white p-4 dark:bg-neutral-900">
            <h2 className="text-lg font-semibold">Discard this change?</h2>
            <p className="text-sm">
              “{discarding.type}” has not been confirmed by the server. If you discard it, it is permanently lost and will never be sent.
            </p>
            <div className="flex justify-end gap-2">
              <button className={btn} onClick={() => setDiscarding(null)}>Keep it</button>
              <button
                className="rounded-lg bg-red-700 px-3 py-1.5 text-sm text-white"
                onClick={() => run(async () => {
                  await engine.discardOp(discarding.opId, { confirmed: true })
                  setDiscarding(null)
                })}
              >
                Discard permanently
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}

function EditDialog({ op, onClose, onSave }: { op: OpMeta; onClose: () => void; onSave: (payload: unknown) => Promise<void> }) {
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    authStore
      .db()
      ?.outbox.get(op.opId)
      .then((o) => live && setText(JSON.stringify(o?.payload ?? null, null, 2)))
      .catch((e: Error) => live && setError(e.message))
    return () => {
      live = false
    }
  }, [op.opId])

  const save = async () => {
    let payload: unknown
    try {
      payload = JSON.parse(text ?? '')
    } catch {
      setError('This is not valid JSON.')
      return
    }
    try {
      await onSave(payload)
      onClose()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="Edit change" className="fixed inset-0 z-30 flex items-end justify-center bg-black/40 p-4 sm:items-center">
      <div className="w-full max-w-lg space-y-3 rounded-lg bg-white p-4 dark:bg-neutral-900">
        <h2 className="text-lg font-semibold">Edit {op.type}</h2>
        {text === null && !error ? (
          <LoadingState />
        ) : (
          <textarea
            aria-label="Change details"
            className="h-56 w-full rounded-lg border border-neutral-300 p-2 font-mono text-xs dark:border-neutral-700 dark:bg-neutral-950"
            value={text ?? ''}
            onChange={(e) => setText(e.target.value)}
          />
        )}
        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        <div className="flex justify-end gap-2">
          <button className={btn} onClick={onClose}>Cancel</button>
          <button className={primary} disabled={text === null} onClick={save}>Save and retry</button>
        </div>
      </div>
    </div>
  )
}
