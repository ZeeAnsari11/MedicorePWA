import { Navigate, useParams } from 'react-router'
import { LoadingState } from '@/components/ui/States'
import { useApiQuery } from '@/offline/query'
import type { Purchase } from './api'
import NewPurchasePage from './NewPurchasePage'

/** Edit a purchase (a paid one only when an admin may, per "Make paid PO editable"). A locked or missing purchase goes back to the list. */
export default function EditPurchasePage() {
  const { id } = useParams<{ id: string }>()
  const q = useApiQuery<Purchase>(id ? `/purchases/${id}` : null)
  if (q.error) return <Navigate to="/purchases" replace />
  if (!q.data) return <LoadingState label="Loading purchase…" />
  if (q.data.isEditable === false) return <Navigate to={`/purchases?open=${q.data.id}`} replace />
  // Remount when a refetch changes the purchase so the form never shows stale lines.
  return <NewPurchasePage key={`${q.data.id}-${q.data.items.length}-${q.data.grandTotal}`} editPurchase={q.data} />
}
