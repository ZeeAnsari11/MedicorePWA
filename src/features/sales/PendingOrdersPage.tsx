import { Link } from 'react-router'
import { btn, cardCls } from '@/components/ui/Modal'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States'
import { wholeAmount } from '@/lib/money'
import { useApiQuery } from '@/offline/query'
import type { QueuedPayload } from '@/offline/replay-transport'
import { useBranchScope } from '../shared/branch'
import { bodyOf, usePendingOps } from './data'
import { lineTotal } from './lines'

type PendingOrder = { id: string; orderNumber: string; placedAt: string; customerName?: string; orderBookerName?: string; itemCount: number; grandTotal: number }

/** The booker's own orders still waiting in Process Orders; open one to add items or change it. */
export default function PendingOrdersPage() {
  const scope = useBranchScope()
  const q = useApiQuery<PendingOrder[]>('/sales/orders/mine', scope ? { branchId: scope } : undefined)
  const orders = q.data ?? []
  // Orders made offline: not on the server yet, but still editable here until they are sent.
  const unsent = usePendingOps('sales', 'sales.create')
  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-semibold">Pending Orders</h1>
        <p className="text-sm text-neutral-500">Your orders waiting to be processed. Open one to add items or change it.</p>
      </div>
      {unsent.length > 0 && (
        <ul className="space-y-2" aria-label="Not sent yet">
          {unsent.map((o) => {
            const total = (bodyOf<{ items?: { quantity: number; unitPrice: number; discountPercent?: number; taxPercent?: number }[] }>(o).items ?? []).reduce((s, it) => s + lineTotal(it), 0)
            const itemCount = bodyOf<{ items?: unknown[] }>(o).items?.length ?? 0
            const editable = !!(o.payload as QueuedPayload).meta
            return (
              <li key={o.opId} className={`${cardCls} border-dashed`} data-testid={`unsent-order-${o.opId}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[15px] font-semibold">{(o.payload as QueuedPayload).label}</p>
                    <p className="text-neutral-500">{new Date(o.createdAt).toLocaleString()} · Not sent yet</p>
                    <p className="text-neutral-500 tabular-nums">{itemCount} {itemCount === 1 ? 'item' : 'items'} · {wholeAmount(Math.round(total))}</p>
                  </div>
                  {editable && <Link className={btn} to={`/sales/pending-orders/queued/${o.opId}`}>Edit</Link>}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {q.error && unsent.length > 0 ? null : q.error ? (
        <ErrorState title="Failed to load pending orders" detail={q.error.message} onRetry={() => void q.refresh()} />
      ) : q.loading && !q.data ? (
        <LoadingState label="Loading pending orders…" />
      ) : orders.length === 0 && unsent.length > 0 ? null : orders.length === 0 ? (
        <EmptyState title="No pending orders" hint="An order you place waits here until it is processed" />
      ) : (
        <ul className="space-y-2">
          {orders.map((o) => (
            <li key={o.id} className={cardCls} data-testid={`pending-order-${o.id}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold">Order {o.orderNumber} · {o.customerName ?? 'Walk-in'}</p>
                  <p className="text-neutral-500">{new Date(o.placedAt).toLocaleString()}{o.orderBookerName ? ` · ${o.orderBookerName}` : ''}</p>
                  <p className="text-neutral-500 tabular-nums">{o.itemCount} {o.itemCount === 1 ? 'item' : 'items'} · {wholeAmount(o.grandTotal)}</p>
                </div>
                <Link className={btn} to={`/sales/pending-orders/${o.id}`}>Edit</Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
