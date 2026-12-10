import { Navigate, useParams } from 'react-router'
import { LoadingState } from '@/components/ui/States'
import { useApiQuery } from '@/offline/query'
import type { Sale } from './api'
import NewSalePage from './NewSalePage'

/** Edit an unpaid sale. A locked or missing invoice goes back to the list. */
export default function EditSalePage() {
  const { id } = useParams<{ id: string }>()
  const q = useApiQuery<Sale>(id ? `/sales/${id}` : null)
  if (q.error) return <Navigate to="/sales" replace />
  if (!q.data) return <LoadingState label="Loading invoice…" />
  if (q.data.isEditable === false) return <Navigate to={`/sales?open=${q.data.id}`} replace />
  // Remount when a refetch changes the invoice so the form never shows stale lines.
  return <NewSalePage key={`${q.data.id}-${q.data.items.length}-${q.data.grandTotal}`} editSale={q.data} />
}
