import { Navigate, useParams } from 'react-router'
import { LoadingState } from '@/components/ui/States'
import { useApiQuery } from '@/offline/query'
import type { Sale } from './api'
import NewSalePage from './NewSalePage'

/** Edit an order still waiting in Process Orders. One that was processed meanwhile goes back to the list. */
export default function EditPendingOrderPage() {
  const { id } = useParams<{ id: string }>()
  const q = useApiQuery<Sale>(id ? `/sales/${id}` : null)
  if (q.error) return <Navigate to="/sales/pending-orders" replace />
  if (!q.data) return <LoadingState label="Loading order…" />
  if (q.data.status !== 'PENDING') return <Navigate to="/sales/pending-orders" replace />
  return <NewSalePage key={`${q.data.id}-${q.data.items.length}-${q.data.grandTotal}`} editSale={q.data} />
}
