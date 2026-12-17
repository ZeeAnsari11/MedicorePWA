import { moneyAmount } from '@/lib/money'
import { useState } from 'react'
import { Link } from 'react-router'
import { ApiError } from '@/api/client'
import { useAuth } from '@/auth/auth-store'
import { can } from '@/auth/permissions'
import { DataNotice } from '@/components/ui/DataNotice'
import { FilterPanel, FilterToggle } from '@/components/ui/FilterPanel'
import { btn, btnPrimary, cardCls, inputCls, Modal } from '@/components/ui/Modal'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States'
import { useOnline } from '@/hooks/useOnline'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import type { SaleItem } from '../sales/api'

type Status = 'OPEN' | 'INVOICED' | 'CANCELLED'
type Challan = {
  id: string; challanNumber: string; customerId: string; customerName?: string; status: Status; items: SaleItem[]; total: number
  notes?: string; orderBookerName: string; saleId?: string; challanDate: string
}

const LABEL: Record<Status, string> = { OPEN: 'Open', INVOICED: 'Invoiced', CANCELLED: 'Cancelled' }
const TONE: Record<Status, string> = {
  OPEN: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100',
  INVOICED: 'bg-teal-100 text-teal-800 dark:bg-teal-900/40 dark:text-teal-200',
  CANCELLED: 'bg-neutral-200 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300',
}
const money = moneyAmount
const qtyOf = (c: Challan) => c.items.reduce((n, i) => n + i.quantity + (i.bonusQuantity ?? 0), 0)
const batchesOf = (i: SaleItem) => [...i.batchAllocations, ...(i.bonusAllocations ?? [])].map((a) => a.batchNumber).filter((b, n, all) => all.indexOf(b) === n).join(', ')

/** Goods handed to customers before a sale is placed. They go into the customer's next sale. */
export default function DeliveryChallansPage() {
  const { record } = useAuth()
  const [status, setStatus] = useState<Status | 'ALL'>('OPEN')
  const [search, setSearch] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const q = useApiQuery<Challan[]>('/delivery-challans', { status, search: search.trim() || undefined })
  const items = q.data ?? []
  const opened = items.find((c) => c.id === openId) ?? null

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">Delivery Challan</h1>
          <p className="text-sm text-neutral-500">Goods handed to customers before a sale is placed. They go into the customer&apos;s next sale.</p>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          {can(record, 'sales:create') && <Link className={btnPrimary} to="/sales/new">New Sale</Link>}
          <FilterToggle />
        </div>
      </div>
      <input className={inputCls} type="search" aria-label="Search challans" placeholder="Search challan number..." value={search} onChange={(e) => setSearch(e.target.value)} />
      <FilterPanel activeCount={status ? 1 : 0}>
        <select className={inputCls} aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as Status | 'ALL')}>
          <option value="OPEN">Open</option><option value="INVOICED">Invoiced</option><option value="CANCELLED">Cancelled</option><option value="ALL">All</option>
        </select>
      </FilterPanel>
      <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />
      {q.error && !q.data ? <ErrorState title="Could not load delivery challans" detail={q.error.message} onRetry={() => void q.refresh()} />
        : q.loading && !q.data ? <LoadingState label="Loading delivery challans…" />
        : (
          <ul className="space-y-2">
            {items.map((c) => (
              <li key={c.id} className={cardCls} data-testid={`challan-${c.id}`}>
                <button className="block w-full text-left" onClick={() => setOpenId(c.id)}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium text-teal-700 dark:text-teal-300">{c.challanNumber}</p>
                      <p>{c.customerName ?? '—'}</p>
                      <p className="text-neutral-500">{new Date(c.challanDate).toLocaleDateString()} · {c.orderBookerName}</p>
                      <p className="text-neutral-500 tabular-nums">{c.items.length} item{c.items.length === 1 ? '' : 's'} · Qty {qtyOf(c)}</p>
                    </div>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${TONE[c.status]}`}>{LABEL[c.status]}</span>
                  </div>
                </button>
              </li>
            ))}
            {items.length === 0 && <EmptyState title="No delivery challans." />}
          </ul>
        )}
      {opened && <ChallanDialog challan={opened} canCancel={can(record, 'delivery_challan:cancel')} onClose={() => setOpenId(null)} />}
    </section>
  )
}

function ChallanDialog({ challan, canCancel, onClose }: { challan: Challan; canCancel: boolean; onClose: () => void }) {
  const online = useOnline()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const cancel = async () => {
    setBusy(true)
    setError(null)
    try {
      await performWrite({ label: `Cancel challan ${challan.challanNumber}`, type: 'challans.cancel', entity: 'delivery-challans', replaySafe: false, request: { method: 'POST', path: `/delivery-challans/${challan.id}/cancel` } })
      invalidateApi()
      onClose()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : (e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={`Delivery challan ${challan.challanNumber}`} onClose={onClose} wide footer={
      confirming ? (
        <>
          <span className="mr-auto self-center text-sm text-neutral-500">The stock goes back. Cancel this challan?</span>
          <button className={btn} disabled={busy} onClick={() => setConfirming(false)}>No</button>
          <button className="rounded-lg bg-red-700 px-3 py-2 text-sm text-white disabled:opacity-50" disabled={busy || !online} onClick={() => void cancel()}>{busy ? 'Cancelling...' : 'Yes, cancel'}</button>
        </>
      ) : (
        <>
          {challan.status === 'OPEN' && canCancel && <button className={btn} disabled={!online} onClick={() => setConfirming(true)}>Cancel challan</button>}
          <button className={btnPrimary} onClick={onClose}>Close</button>
        </>
      )
    }>
      <p className="text-sm text-neutral-500">{challan.customerName ?? 'Customer'} · {new Date(challan.challanDate).toLocaleDateString()} · {challan.orderBookerName} · {LABEL[challan.status]}</p>
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[26rem] text-left text-sm">
          <thead className="text-xs text-neutral-500"><tr><th className="py-1">Product</th><th>Batch #</th><th className="text-right">Qty</th><th className="text-right">Bonus</th><th className="text-right">Unit price</th><th className="text-right">Total</th></tr></thead>
          <tbody>
            {challan.items.map((i, n) => (
              <tr key={`${i.productId}-${n}`} className="border-t border-neutral-200 dark:border-neutral-800">
                <td className="py-1 font-medium">{i.productName}</td><td>{batchesOf(i)}</td>
                <td className="text-right tabular-nums">{i.quantity}</td><td className="text-right tabular-nums">{i.bonusQuantity || ''}</td>
                <td className="text-right tabular-nums">{money(i.unitPrice)}</td><td className="text-right tabular-nums">{money(i.lineTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-neutral-500">Nothing is charged for a challan: it is not on the customer&apos;s ledger.</p>
      {challan.notes && <p className="text-sm">Notes: {challan.notes}</p>}
    </Modal>
  )
}
