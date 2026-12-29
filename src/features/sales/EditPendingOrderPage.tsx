import { useEffect } from 'react'
import { Link, useParams } from 'react-router'
import { authStore } from '@/auth/auth-store'
import { btn } from '@/components/ui/Modal'
import { EmptyState, LoadingState } from '@/components/ui/States'
import { useOnline } from '@/hooks/useOnline'
import { removeFromCachedLists } from '@/offline/cache'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import type { Sale } from './api'
import NewSalePage from './NewSalePage'

const back = <Link className={btn} to="/sales/pending-orders">Back to Pending Orders</Link>

/** Edit an order still waiting in Process Orders. One that was processed meanwhile says so instead of opening. */
export default function EditPendingOrderPage() {
  const { id } = useParams<{ id: string }>()
  const online = useOnline()
  const q = useApiQuery<Sale>(id ? `/sales/${id}` : null)
  // Confirmed (or removed) meanwhile: it leaves the saved Pending Orders list at once instead of waiting for the next refresh.
  const gone = !!id && ((!!q.data && q.data.status !== 'PENDING' && !q.fromCache) || (!q.data && !q.loading && online))
  useEffect(() => {
    const db = authStore.db()
    if (!gone || !db || !id) return
    void removeFromCachedLists(db, '/sales/orders/mine', id).then(invalidateApi)
  }, [gone, id])
  if (q.data && q.data.status === 'PENDING') {
    return <NewSalePage key={`${q.data.id}-${q.data.items.length}-${q.data.grandTotal}`} editSale={q.data} />
  }
  if (q.data) {
    return <EmptyState title="This order is already confirmed" hint="It was processed by the admin, so it can no longer be edited." action={back} />
  }
  if (q.loading) return <LoadingState label="Loading order…" />
  if (!online) {
    return (
      <EmptyState
        title="This order may already be confirmed"
        hint="You are offline, so its latest status can't be checked. If the admin has confirmed it, it can no longer be edited. Connect to the internet to see its current status; the list will update by itself."
        action={back}
      />
    )
  }
  return <EmptyState title="This order is no longer available" hint="It was confirmed or removed, so it can no longer be edited." action={back} />
}
