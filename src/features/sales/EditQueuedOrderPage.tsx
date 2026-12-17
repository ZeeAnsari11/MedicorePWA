import { Navigate, useParams } from 'react-router'
import { useLiveQuery } from 'dexie-react-hooks'
import { authStore } from '@/auth/auth-store'
import { LoadingState } from '@/components/ui/States'
import type { QueuedPayload } from '@/offline/replay-transport'
import NewSalePage from './NewSalePage'

/** Edit an order made offline that has not been sent yet. Once the server has it, it is edited from the list like any order. */
export default function EditQueuedOrderPage() {
  const { opId } = useParams<{ opId: string }>()
  const db = authStore.db()
  const op = useLiveQuery(async () => (db && opId ? ((await db.outbox.get(opId)) ?? null) : null), [db, opId])
  if (op === undefined) return <LoadingState label="Loading order…" />
  const editable = op && op.type === 'sales.create' && op.status !== 'applied' && !!(op.payload as QueuedPayload).meta
  if (!editable) return <Navigate to="/sales/pending-orders" replace />
  return <NewSalePage key={op.opId} queued={op} />
}
