import { FilterPanel, FilterToggle } from '@/components/ui/FilterPanel'
import { useEffect, useMemo, useState } from 'react'
import { ApiError } from '@/api/client'
import { useAuth } from '@/auth/auth-store'
import { can, isAdmin } from '@/auth/permissions'
import { DataNotice } from '@/components/ui/DataNotice'
import { btn, btnPrimary, cardCls, inputCls, Modal } from '@/components/ui/Modal'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States'
import { useOnline } from '@/hooks/useOnline'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import { dealerPriceFromCp } from '../purchases/lines'
import type { ProductRow } from '../products/api'
import type { Sale } from '../sales/api'
import { useBranchScope } from '../shared/branch'

type Booker = { orderBookerId: string; orderBookerName: string; count: number }
type OrderRow = { id: string; orderNumber: string; placedAt: string; customerName?: string; itemCount: number; grandTotal: number; advanceWouldCover?: number; customerAdvance?: number }

import { moneyAmount, priceAmount, roundPrice, wholeAmount } from '@/lib/money'
import { formatPacking } from '@/lib/packing'
import { customerLabel } from '@/lib/customer-label'
const money = moneyAmount
/** Calendar day in Pakistan time (UTC+5, no DST), matching the web. */
const karachiToday = () => new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 10)
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Karachi' })
/** Green when the rate is above what the customer last paid, red when below, none when equal or unknown. */
const rateTone = (price: number, last?: number) => (last === undefined || price === last ? '' : price > last ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400')
const highlighted = (i: { discountPercent?: number; bonusQuantity?: number; priceFlagged?: boolean }) => (i.discountPercent ?? 0) > 0 || (i.bonusQuantity ?? 0) > 0 || !!i.priceFlagged

/** Confirm or reject the orders placed by each Order Booker. */
export default function ProcessOrdersPage() {
  const scope = useBranchScope()
  const [date, setDate] = useState(karachiToday())
  const [bookerId, setBookerId] = useState<string | null>(null)
  const q = useApiQuery<Booker[]>('/sales/orders/summary', { date })
  const booker = (q.data ?? []).find((b) => b.orderBookerId === bookerId)

  return (
    <section className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">Process Orders</h1>
          <p className="text-sm text-neutral-500">Confirm or reject the orders placed by each Order Booker.</p>
        </div>
        <FilterToggle />
      </div>
      <FilterPanel activeCount={date !== karachiToday() ? 1 : 0}>
        <input className={inputCls} type="date" aria-label="Order date" value={date} max={karachiToday()} onChange={(e) => { setDate(e.target.value || karachiToday()); setBookerId(null) }} />
        <button className={btn} disabled={date === karachiToday()} onClick={() => { setDate(karachiToday()); setBookerId(null) }}>Clear filters</button>
      </FilterPanel>
      <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />
      {q.error && !q.data ? <ErrorState title="Failed to load pending orders" detail={q.error.message} onRetry={() => void q.refresh()} />
        : q.loading && !q.data ? <LoadingState label="Loading…" />
        : booker ? <BookerOrders date={date} booker={booker} scope={scope} onBack={() => setBookerId(null)} />
        : bookerId ? (
          <div className="space-y-3"><p className="text-sm text-neutral-500">No pending orders left for this Order Booker.</p><button className={btn} onClick={() => setBookerId(null)}>← Order Bookers</button></div>
        ) : (q.data ?? []).length === 0 ? <EmptyState title="No pending orders for this date." />
        : (
          <ul className="space-y-2">
            {(q.data ?? []).map((b) => (
              <li key={b.orderBookerId} className={cardCls}>
                <button className="flex w-full items-center justify-between text-left" onClick={() => setBookerId(b.orderBookerId)}>
                  <span className="font-medium">{b.orderBookerName}</span>
                  <span className="tabular-nums text-neutral-500">{b.count} {b.count === 1 ? 'order' : 'orders'}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
    </section>
  )
}

function BookerOrders({ date, booker, scope, onBack }: { date: string; booker: Booker; scope: string | null; onBack: () => void }) {
  const online = useOnline()
  const q = useApiQuery<OrderRow[]>('/sales/orders', { date, orderBookerId: booker.orderBookerId })
  const orders = useMemo(() => q.data ?? [], [q.data])
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [action, setAction] = useState<'confirm' | 'reject' | null>(null)
  const [noAdvance, setNoAdvance] = useState<Set<string>>(new Set())
  const [viewing, setViewing] = useState<string | null>(null)
  const [preview, setPreview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Only orders still in the list count as selected (others were processed, or the day changed).
  const selected = useMemo(() => { const ids = new Set(orders.map((o) => o.id)); return new Set([...picked].filter((id) => ids.has(id))) }, [picked, orders])
  const allSelected = orders.length > 0 && selected.size === orders.length
  const toggle = (id: string) => setPicked(() => { const n = new Set(selected); if (!n.delete(id)) n.add(id); return n })
  const advanceOrders = orders.filter((o) => selected.has(o.id) && o.advanceWouldCover !== undefined)
  const toggleNoAdvance = (id: string) => setNoAdvance((p) => { const n = new Set(p); if (!n.delete(id)) n.add(id); return n })
  const day = date === karachiToday() ? "Today's" : date

  const run = async () => {
    if (!action) return
    const ids = [...selected]
    setBusy(true)
    setError(null)
    try {
      const noAdv = ids.filter((id) => noAdvance.has(id))
      await performWrite({
        label: `${action === 'confirm' ? 'Confirm' : 'Reject'} ${ids.length} order${ids.length === 1 ? '' : 's'}`, type: `orders.${action}`, entity: 'sales',
        request: { method: 'POST', path: `/sales/orders/${action}`, body: { saleIds: ids, ...(scope ? { branchId: scope } : {}), ...(action === 'confirm' && noAdv.length ? { noAdvanceSaleIds: noAdv } : {}) } },
      })
      invalidateApi()
      setPicked(new Set())
      setAction(null)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : (e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button className={btn} onClick={onBack}>← Order Bookers</button>
        <h2 className="font-semibold">{booker.orderBookerName} — {day} Orders</h2>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-neutral-500">{selected.size} {selected.size === 1 ? 'order' : 'orders'} selected</span>
        <button className={btnPrimary} disabled={selected.size === 0 || busy} onClick={() => { setNoAdvance(new Set()); setError(null); setAction('confirm') }}>Confirm Selected</button>
        <button className="rounded-lg bg-red-700 px-3 py-2 text-sm text-white disabled:opacity-50" disabled={selected.size === 0 || busy} onClick={() => { setError(null); setAction('reject') }}>Reject Selected</button>
        <button className={btn} disabled={orders.length === 0} onClick={() => setPreview(true)}>Preview</button>
      </div>
      {!online && <p role="status" className="text-xs text-neutral-500">You are offline. This is saved on this device and sent when you are back online.</p>}
      <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />
      {q.loading && !q.data ? <LoadingState /> : (
        <>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" aria-label="Select all" checked={allSelected} disabled={orders.length === 0} onChange={() => setPicked(allSelected ? new Set() : new Set(orders.map((o) => o.id)))} /> Select all</label>
          <ul className="space-y-2">
            {orders.map((o) => (
              <li key={o.id} className={cardCls}>
                <div className="flex items-start gap-3">
                  <input type="checkbox" className="mt-1" aria-label={`Select ${o.orderNumber}`} checked={selected.has(o.id)} onChange={() => toggle(o.id)} />
                  <div className="min-w-0 flex-1">
                    <button className="font-medium text-teal-700 underline-offset-4 hover:underline dark:text-teal-300" onClick={() => setViewing(o.id)}>{o.orderNumber}</button>
                    <p>{o.customerName ?? 'Walk-in customer'}</p>
                    <p className="text-neutral-500">{timeOf(o.placedAt)} · {o.itemCount} {o.itemCount === 1 ? 'item' : 'items'}</p>
                    {o.advanceWouldCover !== undefined && <span className="mt-1 inline-block rounded-full bg-teal-100 px-2 py-0.5 text-xs text-teal-800 dark:bg-teal-900/40 dark:text-teal-200">{o.advanceWouldCover >= o.grandTotal - 0.005 ? 'Paid from advance' : `Advance ${money(o.advanceWouldCover)} applied`}</span>}
                  </div>
                  <b className="tabular-nums">{money(o.grandTotal)}</b>
                </div>
              </li>
            ))}
            {orders.length === 0 && <EmptyState title="No pending orders for this date." />}
          </ul>
        </>
      )}

      {action && (
        <Modal title={action === 'confirm' ? 'Confirm orders' : 'Reject orders'} onClose={() => !busy && setAction(null)} footer={<><button className={btn} disabled={busy} onClick={() => setAction(null)}>Cancel</button><button className={action === 'reject' ? 'rounded-lg bg-red-700 px-3 py-2 text-sm text-white disabled:opacity-50' : btnPrimary} disabled={busy} onClick={() => void run()}>{busy ? 'Processing...' : action === 'confirm' ? 'Yes, confirm' : 'Yes, reject'}</button></>}>
          <p className="text-sm">{action === 'confirm' ? `Confirm ${selected.size} ${selected.size === 1 ? 'order' : 'orders'}? Each gets an invoice number and appears on the Sales page.` : `Reject ${selected.size} ${selected.size === 1 ? 'order' : 'orders'}? The stock goes back to its batches and the orders are removed. This cannot be undone.`}</p>
          {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          {action === 'confirm' && advanceOrders.length > 0 && (
            <div className="space-y-2 rounded-lg border border-neutral-300 p-3 dark:border-neutral-700">
              <p className="text-sm font-medium">{advanceOrders.length === 1 ? 'This customer has' : 'These customers have'} an advance on account. Tick an order to adjust the advance in its invoice.</p>
              {advanceOrders.map((o) => (
                <label key={o.id} className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-1" aria-label={`Adjust advance in ${o.orderNumber}`} checked={!noAdvance.has(o.id)} onChange={() => toggleNoAdvance(o.id)} />
                  <span><b>{o.orderNumber}</b> · {o.customerName ?? 'Customer'}<span className="block text-xs text-neutral-500">Advance {money(o.customerAdvance ?? o.advanceWouldCover ?? 0)}. Adjusts {wholeAmount(o.advanceWouldCover ?? 0)} of the {wholeAmount(o.grandTotal)} invoice.</span></span>
                </label>
              ))}
            </div>
          )}
        </Modal>
      )}
      {viewing && <OrderDetail id={viewing} scope={scope} onClose={() => setViewing(null)} />}
      {preview && <Preview title={`${booker.orderBookerName} — ${day} Orders`} date={date} bookerId={booker.orderBookerId} onClose={() => setPreview(false)} />}
    </div>
  )
}

/** The lines of an order, as cards; `edit` turns each Rate into a box (a pending order's price can change before it is confirmed). */
function OrderLines({ items, edit }: { items: Sale['items']; edit?: { values: Record<number, string>; errors: Record<number, string>; onChange: (i: number, v: string) => void } }) {
  return (
    <ul className="space-y-2">
      {items.map((it, i) => {
        const expiry = [...new Set(it.batchAllocations.map((a) => new Date(a.expiryDate).toLocaleDateString('en-GB')))].join(', ')
        const shown = Number(edit?.values[i] ?? it.unitPrice)
        return (
          <li key={`${it.productId}-${i}`} className={`${cardCls} ${highlighted(it) ? 'bg-amber-100/70 font-semibold dark:bg-amber-400/15' : ''}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p>{i + 1}. {it.productName}{it.packing ? <span className="font-normal text-neutral-500"> · {formatPacking(it.packing)}</span> : null}</p>
                {it.productDescription && <p className="font-normal text-neutral-500">{it.productDescription}</p>}
                <p className="font-normal text-neutral-500">Batch {it.batchAllocations.map((a) => a.batchNumber).join(', ')} · Exp {expiry}</p>
                <p className="font-normal text-neutral-500 tabular-nums">Qty {it.quantity}{it.bonusQuantity ? ` + ${it.bonusQuantity} bonus` : ''}{it.discountPercent ? ` · Disc ${it.discountPercent}%` : ''}{it.taxPercent ? ` · Tax ${it.taxPercent}%` : ''}</p>
              </div>
              <div className="shrink-0 text-right">
                {edit ? (
                  <>
                    <input type="number" min={0} step="0.01" aria-label={`Rate for ${it.productName}`} aria-invalid={!!edit.errors[i]} title={it.lastPrice !== undefined ? `Last price ${money(it.lastPrice)}` : undefined} className={`${inputCls} w-24 text-right ${edit.errors[i] ? 'border-red-600' : ''} ${rateTone(shown, it.lastPrice)}`} value={edit.values[i] ?? String(it.unitPrice)} onChange={(e) => edit.onChange(i, e.target.value)} />
                    {edit.errors[i] && <p className="max-w-[10rem] text-xs font-normal text-red-600">{edit.errors[i]}</p>}
                  </>
                ) : <p className={`tabular-nums ${rateTone(it.unitPrice, it.lastPrice)}`} title={it.lastPrice !== undefined ? `Last price ${money(it.lastPrice)}` : undefined}>@ {money(it.unitPrice)}</p>}
                <p className="tabular-nums">{money(it.lineTotal)}</p>
              </div>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

function OrderDetail({ id, scope, onClose }: { id: string; scope: string | null; onClose: () => void }) {
  const { record } = useAuth()
  const q = useApiQuery<Sale>(`/sales/${id}`)
  const sale = q.data
  const products = useApiQuery<ProductRow[]>('/products', undefined, { branch: sale?.branchId ?? scope })
  const cpOf = useMemo(() => new Map((products.data ?? []).map((p) => [p.id, p.cp])), [products.data])
  const [typed, setTyped] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => setTyped({}), [id, sale?.grandTotal])
  const pending = sale?.status === 'PENDING'
  const admin = isAdmin(record)

  // The lowest rate: the dealer price for an order booker, CP for an admin (as when the order was booked).
  const errors: Record<number, string> = {}
  sale?.items.forEach((item, index) => {
    const text = typed[index]
    const cp = cpOf.get(item.productId)
    if (text === undefined || text.trim() === '' || cp === undefined) return
    const net = (Number(text) || 0) * (1 - (item.discountPercent ?? 0) / 100)
    const floor = admin ? roundPrice(cp) : dealerPriceFromCp(cp)
    if (roundPrice(net) < floor) errors[index] = !admin ? `Below dealer price (${priceAmount(floor)})` : can(record, 'sales:view_prices') ? `Below cost (${priceAmount(floor)})` : 'Below minimum price'
  })
  const changed = sale ? sale.items.flatMap((item, index) => { const t = typed[index]; return t !== undefined && t.trim() !== '' && Number(t) !== item.unitPrice ? [{ index, unitPrice: Number(t) }] : [] }) : []

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      await performWrite({ label: `Update prices · ${sale?.orderNumber ?? ''}`, type: 'orders.prices', entity: 'sales', request: { method: 'PATCH', path: `/sales/orders/${id}/prices`, body: { lines: changed, ...(scope ? { branchId: scope } : {}) } } })
      invalidateApi()
      setTyped({})
      void q.refresh()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : (e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={sale?.orderNumber ?? 'Order'} onClose={onClose} wide footer={<button className={btn} onClick={onClose}>Close</button>}>
      {!sale ? (q.error ? <p role="alert" className="text-sm text-red-600">{q.error.message}</p> : <LoadingState />) : (
        <>
          <p className="text-sm text-neutral-500">{sale.orderBookerName} · {sale.customerName ? customerLabel(sale.customerName, sale.customerTerritory) : 'Walk-in customer'} · {timeOf(sale.saleDate)}</p>
          {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          <OrderLines items={sale.items} edit={pending ? { values: typed, errors, onChange: (i, v) => setTyped((p) => ({ ...p, [i]: v })) } : undefined} />
          {pending && (
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-neutral-500">Change a rate before confirming; the customer&apos;s advance is then applied to the new total.</p>
              <button className={btnPrimary} disabled={changed.length === 0 || busy || Object.keys(errors).length > 0} onClick={() => void save()}>{busy ? 'Saving...' : 'Save prices'}</button>
            </div>
          )}
          <dl className="ml-auto w-56 space-y-1 text-sm tabular-nums">
            {([['Subtotal', sale.subtotal], ['Discount', sale.discountTotal], ['Tax', sale.taxTotal]] as const).map(([k, v]) => <div key={k} className="flex justify-between"><dt className="text-neutral-500">{k}</dt><dd>{money(v)}</dd></div>)}
            <div className="flex justify-between font-semibold"><dt>Total</dt><dd>{money(sale.grandTotal)}</dd></div>
            <div className="flex justify-between"><dt className="text-neutral-500">Paid</dt><dd>{money(sale.amountPaid)}</dd></div>
          </dl>
          {sale.notes && <p className="text-sm text-neutral-500">{sale.notes}</p>}
        </>
      )}
    </Modal>
  )
}

/** Every pending order of the booker with its lines, as one scrollable report. */
function Preview({ title, date, bookerId, onClose }: { title: string; date: string; bookerId: string; onClose: () => void }) {
  const q = useApiQuery<Sale[]>('/sales/orders/preview', { date, orderBookerId: bookerId })
  const sales = q.data ?? []
  const itemCount = sales.reduce((n, s) => n + s.items.length, 0)
  const total = sales.reduce((n, s) => n + s.grandTotal, 0)
  return (
    <Modal title={title} onClose={onClose} wide footer={<button className={btn} onClick={onClose}>Close</button>}>
      <p className="text-sm text-neutral-500">{!q.data ? 'Loading...' : `${sales.length} ${sales.length === 1 ? 'order' : 'orders'} · ${itemCount} ${itemCount === 1 ? 'item' : 'items'} · ${money(total)}`}</p>
      {sales.map((s) => (
        <section key={s.id} className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-neutral-200 pb-1 dark:border-neutral-800">
            <h3 className="text-sm font-semibold">{s.orderNumber}</h3>
            <p className="text-xs text-neutral-500">{timeOf(s.saleDate)} · {s.customerName ? customerLabel(s.customerName, s.customerTerritory) : 'Walk-in customer'}</p>
          </div>
          <OrderLines items={s.items} />
          <p className="text-right text-sm"><span className="text-neutral-500">Paid {money(s.amountPaid)} · </span><b>Order total {money(s.grandTotal)}</b></p>
        </section>
      ))}
    </Modal>
  )
}
