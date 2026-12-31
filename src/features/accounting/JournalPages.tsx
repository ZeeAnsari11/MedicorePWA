import { roundMoney, moneyAmount, wholeAmount } from '@/lib/money'
import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ApiError } from '@/api/client'
import { useDialogDraft } from '@/lib/form-draft'
import { DraftNotice } from '@/components/ui/DraftNotice'
import { useAuth } from '@/auth/auth-store'
import { can, isAdmin } from '@/auth/permissions'
import { FilterPanel, FilterToggle } from '@/components/ui/FilterPanel'
import { CardIcon, type CardIconName } from '@/components/ui/CardIcon'
import { DataNotice } from '@/components/ui/DataNotice'
import { btn, btnPrimary, cardCls, inputCls, Modal } from '@/components/ui/Modal'
import { ReportButton } from '@/components/ui/ReportButton'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States'
import { useOnline } from '@/hooks/useOnline'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import { useBranchChoice, useBranchScope } from '../shared/branch'
import { receiptBody, receiptUpdateBody, visibleReceipts, type JournalEntry, type ReceiptKind } from './journal-api'
import type { Account } from './payments-api'
import { Select } from '@/components/ui/Select'

const money = moneyAmount
const todayIso = () => new Date().toISOString().slice(0, 10)

export function GeneralReceiptsPage() {
  const { record } = useAuth()
  const scope = useBranchScope()
  const [params, setParams] = useSearchParams()
  const [recording, setRecording] = useState(false)
  const [detail, setDetail] = useState<JournalEntry | null>(null)
  const [range, setRange] = useState({ from: '', to: '' })
  const [kind, setKind] = useState<ReceiptKind>('ALL')
  const [search, setSearch] = useState('')
  const q = useApiQuery<JournalEntry[]>('/accounting/journal-entries', scope ? { branchId: scope } : undefined)
  const accounts = useApiQuery<Account[]>('/accounting/accounts')
  const cashId = (accounts.data ?? []).find((a) => a.systemKey === 'CASH')?.id
  const entries = q.data ?? []
  const visible = useMemo(() => visibleReceipts(entries, { ...range, kind, cashId, search }), [entries, range, kind, cashId, search])

  // Opened from a link elsewhere (?open=<id>), e.g. a ledger row.
  const openId = params.get('open')
  useEffect(() => {
    const m = openId ? entries.find((e) => e.id === openId) : undefined
    if (m) { setDetail(m); setParams({}, { replace: true }) }
  }, [openId, entries]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h1 className="text-xl font-semibold">General Receipts</h1><p className="text-sm text-neutral-500">Record money received that is not a sale, plus every posted entry — sales, purchases, payments, expenses and returns.</p></div>
        <FilterToggle />
      </div>
      <div className="flex gap-2">
        <div className="flex flex-1 flex-wrap gap-2 [&>*]:flex-1">
          <ReportButton title="General Receipts" subtitle={range.from || range.to ? `${range.from || 'start'} to ${range.to || 'today'}` : 'All dates'} info={kind === 'ALL' ? undefined : [`Type: ${kind === 'CREDIT' ? 'Credit (Cash In)' : 'Debit (Cash Out)'}`]} totalColumns={['Debit', 'Credit']}
            rows={visible.map((e) => ({ 'Entry #': e.receiptNumber ?? e.entryNumber, Date: new Date(e.entryDate).toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' }), Description: e.description, Debit: roundMoney(e.totalDebit), Credit: roundMoney(e.totalCredit), Status: e.status }))} />
          {can(record, 'acc_journal_entries:create') && <button className={btnPrimary} onClick={() => setRecording(true)}>New Receipt</button>}
        </div>
      </div>
      <FilterPanel activeCount={(range.from || range.to ? 1 : 0) + (kind !== 'ALL' ? 1 : 0)}>
      <div className="grid grid-cols-2 gap-2">
        <input className={`${inputCls} col-span-2`} type="search" aria-label="Search entries" placeholder="Search entries..." value={search} onChange={(e) => setSearch(e.target.value)} />
        <input className={inputCls} type="date" aria-label="From date" value={range.from} max={range.to || undefined} onChange={(e) => setRange({ from: e.target.value, to: range.to && e.target.value > range.to ? e.target.value : range.to })} />
        <input className={inputCls} type="date" aria-label="To date" value={range.to} min={range.from || undefined} onChange={(e) => setRange({ ...range, to: e.target.value })} />
        <Select className={`${inputCls} col-span-2`} aria-label="Type" value={kind} onChange={(e) => setKind(e.target.value as ReceiptKind)}><option value="ALL">All types</option><option value="CREDIT">Credit (Cash In)</option><option value="DEBIT">Debit (Cash Out)</option></Select>
      </div>
      </FilterPanel>
      <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />
      {q.error && !q.data ? <ErrorState title="Failed to load journal entries" detail={q.error.message} onRetry={() => void q.refresh()} />
        : q.loading && !q.data ? <LoadingState />
        : (
          <ul className="space-y-2">
            {visible.map((e) => (
              <li key={e.id} className={cardCls}>
                <button className="block w-full text-left" onClick={() => setDetail(e)}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[15px] font-semibold">{e.receiptNumber ?? e.entryNumber} <span className="ml-1 rounded-full border border-neutral-300 px-2 text-xs font-normal dark:border-neutral-600">{e.status}</span></p>
                      <p className="text-neutral-500">{new Date(e.entryDate).toLocaleDateString()}</p>
                      <p>{e.description}</p>
                    </div>
                    <div className="shrink-0 text-right tabular-nums"><p>Dr {money(e.totalDebit)}</p><p>Cr {money(e.totalCredit)}</p></div>
                  </div>
                </button>
              </li>
            ))}
            {visible.length === 0 && <EmptyState title="No entries match" />}
          </ul>
        )}
      {detail && <ReceiptDetail entry={entries.find((e) => e.id === detail.id) ?? detail} cashId={cashId} accounts={accounts.data ?? []} onClose={() => setDetail(null)} />}
      {recording && <NewReceipt cashId={cashId ?? ''} accounts={accounts.data ?? []} defaultBranchId={scope} onClose={() => setRecording(false)} />}
    </section>
  )
}

function ReceiptDetail({ entry, cashId, accounts, onClose }: { entry: JournalEntry; cashId?: string; accounts: Account[]; onClose: () => void }) {
  const { record } = useAuth()
  const [editing, setEditing] = useState(false)
  const [direction, setDirection] = useState<'CREDIT' | 'DEBIT'>('CREDIT')
  const [entryDate, setEntryDate] = useState('')
  const [amountText, setAmountText] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const cashLine = entry.lines.find((l) => l.accountId === cashId)
  const type = cashLine ? (cashLine.debit > 0 ? 'Cash In' : 'Cash Out') : '—'
  const amount = cashLine ? Math.max(cashLine.debit, cashLine.credit) : entry.totalDebit
  // Only a live General Receipt can be edited, and it is edited in place.
  const canEdit = entry.sourceType === 'MANUAL' && entry.status === 'POSTED' && can(record, 'acc_journal_entries:update')
  const credit = direction === 'CREDIT'
  const otherId = accounts.find((a) => a.systemKey === (credit ? 'OTHER_INCOME' : 'OTHER_EXPENSES'))?.id ?? ''
  const value = Number(amountText) || 0
  const canSave = value > 0 && !!cashId && !!otherId && description.trim().length > 0 && !!entryDate

  const startEdit = () => {
    setDirection(cashLine && cashLine.credit > 0 ? 'DEBIT' : 'CREDIT')
    setEntryDate(new Date(entry.entryDate).toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' }))
    setAmountText(String(amount)); setDescription(entry.description); setError(null); setEditing(true)
  }
  const save = async () => {
    if (!cashId) return
    setBusy(true); setError(null)
    try {
      await performWrite({
        label: `Edit receipt ${entry.receiptNumber ?? entry.entryNumber} · ${money(value)}`, type: 'journal-entries.update', entity: 'journal-entries', clientId: entry.id, replaySafe: true,
        request: { method: 'PATCH', path: `/accounting/journal-entries/${entry.id}`, body: receiptUpdateBody({ credit, value, cashId, otherId, entryDate, description }) },
      })
      invalidateApi(); setEditing(false)
    } catch (e) { setError(e instanceof ApiError ? e.message : (e as Error).message) } finally { setBusy(false) }
  }

  if (editing) {
    return (
      <Modal title={String(entry.entryNumber)} onClose={() => !busy && onClose()} footer={<><button className={btn} disabled={busy} onClick={() => setEditing(false)}>Cancel</button><button className={btnPrimary} disabled={!canSave || busy} onClick={() => void save()}>{busy ? 'Saving...' : 'Save changes'}</button></>}>
        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block text-sm">Type<Select className={inputCls} value={direction} onChange={(e) => setDirection(e.target.value as 'CREDIT' | 'DEBIT')}><option value="CREDIT">Credit (Cash In)</option><option value="DEBIT">Debit (Cash Out)</option></Select></label>
          <label className="block text-sm">Date<input className={inputCls} type="date" value={entryDate} onChange={(e) => setEntryDate(e.target.value)} /></label>
          <label className="block text-sm">Amount<input className={inputCls} type="number" inputMode="decimal" min="0" step="0.01" value={amountText} onChange={(e) => setAmountText(e.target.value)} /></label>
        </div>
        <label className="block text-sm">Description *<input className={inputCls} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
      </Modal>
    )
  }
  return (
    <Modal title={String(entry.entryNumber)} onClose={onClose} footer={<>{canEdit && <button className={btn} onClick={startEdit}>Edit</button>}<button className={btn} onClick={onClose}>Close</button></>}>
      <p className="text-sm"><span className="rounded-full border border-neutral-300 px-2 text-xs dark:border-neutral-600">{entry.status}</span></p>
      <div className="grid grid-cols-2 gap-3 text-sm">
        <div><span className="text-neutral-500">Type: </span>{type}</div>
        <div><span className="text-neutral-500">Amount: </span>{money(amount)}</div>
        <div><span className="text-neutral-500">Date: </span>{new Date(entry.entryDate).toLocaleDateString()}</div>
        <div><span className="text-neutral-500">Branch: </span>{(record?.branches ?? []).find((b) => b.id === entry.branchId)?.name ?? '—'}</div>
        <div className="col-span-2"><span className="text-neutral-500">Description: </span>{entry.description}</div>
        {entry.reversalOfEntryId && <div className="col-span-2 text-neutral-500">Reverses entry {entry.reversalOfEntryId}</div>}
        {entry.reversedByEntryId && <div className="col-span-2 text-neutral-500">Reversed by entry {entry.reversedByEntryId}</div>}
      </div>
    </Modal>
  )
}

/** Credit adds money to cash/bank and counts as income; debit takes money out and counts as an expense. */
function NewReceipt({ cashId, accounts, defaultBranchId, onClose }: { cashId: string; accounts: Account[]; defaultBranchId: string | null; onClose: () => void }) {
  const { record } = useAuth()
  const online = useOnline()
  const bc = useBranchChoice()
  const main = (record?.branches ?? []).find((b) => b.isMain && b.isActive) ?? bc.active[0]
  const [picked, setPicked] = useState(defaultBranchId ?? '')
  const branchId = bc.lockedBranchId ?? (picked || main?.id || '')
  const [direction, setDirection] = useState<'CREDIT' | 'DEBIT'>('CREDIT')
  const [entryDate, setEntryDate] = useState(todayIso())
  const [amount, setAmount] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const credit = direction === 'CREDIT'
  const draft = useDialogDraft('receipt', true, { picked, direction, entryDate, amount, description },
    (d) => { setPicked(d.picked); setDirection(d.direction); setEntryDate(d.entryDate); setAmount(d.amount); setDescription(d.description) },
    (d) => !d.amount && !d.description.trim())
  const discard = () => { draft.clear(); setPicked(defaultBranchId ?? ''); setDirection('CREDIT'); setEntryDate(todayIso()); setAmount(''); setDescription('') }
  const otherId = accounts.find((a) => a.systemKey === (credit ? 'OTHER_INCOME' : 'OTHER_EXPENSES'))?.id ?? ''
  const value = Number(amount) || 0
  const canSubmit = value > 0 && !!cashId && !!otherId && description.trim().length > 0 && !!branchId

  const submit = async () => {
    setBusy(true); setError(null)
    try {
      await performWrite({ label: `Receipt ${credit ? 'in' : 'out'} ${money(value)} · ${description.trim()}`, type: 'journal-entries.create', entity: 'journal-entries', request: { method: 'POST', path: '/accounting/journal-entries', body: receiptBody({ credit, value, cashId, otherId, branchId, entryDate, description }) } })
      draft.clear(); invalidateApi(); onClose()
    } catch (e) { setError(e instanceof ApiError ? e.message : (e as Error).message) } finally { setBusy(false) }
  }
  return (
    <Modal title="New Receipt" onClose={() => !busy && onClose()} footer={<><button className={btn} disabled={busy} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={!canSubmit || busy} onClick={() => void submit()}>{busy ? 'Saving...' : 'Save Receipt'}</button></>}>
      {draft.resumed && <DraftNotice what="receipt" onDiscard={discard} />}
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!online && <p className="text-xs text-neutral-500">You are offline. This is saved on this device and sent when you are back online.</p>}
      <label className="block text-sm">Branch
        {bc.lockedBranchId ? <input className={inputCls} readOnly disabled value={(record?.branches ?? []).find((b) => b.id === branchId)?.name ?? ''} /> : <Select className={inputCls} aria-label="Branch" value={branchId} onChange={(e) => setPicked(e.target.value)}>{bc.active.map((b) => <option key={b.id} value={b.id}>{b.isMain ? `${b.name} (Main)` : b.name}</option>)}</Select>}
      </label>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-sm">Type<Select className={inputCls} value={direction} onChange={(e) => setDirection(e.target.value as 'CREDIT' | 'DEBIT')}><option value="CREDIT">Credit (Cash In)</option><option value="DEBIT">Debit (Cash Out)</option></Select></label>
        <label className="block text-sm">Date<input className={inputCls} type="date" value={entryDate} onChange={(e) => setEntryDate(e.target.value)} /></label>
        <label className="block text-sm">Amount<input className={inputCls} type="number" inputMode="decimal" min="0" step="0.01" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      </div>
      <label className="block text-sm">Description *<input className={inputCls} value={description} onChange={(e) => setDescription(e.target.value)} placeholder={credit ? 'e.g. Sold empty cartons' : 'e.g. Carton disposal fee'} /></label>
      <p className="text-xs text-neutral-500">{credit ? 'Adds the amount to cash or bank and counts it as income on the Profit & Loss. Shows under Receipts on Cash Flow.' : 'Takes the amount out of cash or bank and counts it as an expense on the Profit & Loss. Shows under Payments on Cash Flow.'}</p>
    </Modal>
  )
}

const LINKS: { title: string; description: string; to: string; key: string; icon: CardIconName }[] = [
  { title: 'Customer Ledger', description: 'Per-customer running balance: invoices, payments, advances.', to: '/accounting/customer-ledger', key: 'acc_customer_ledger', icon: 'users' },
  { title: 'Vendor Ledger', description: 'Per-vendor payable history and advances.', to: '/accounting/vendor-ledger', key: 'acc_vendor_ledger', icon: 'wallet' },
  { title: 'Sale Receipts', description: 'Money received from customers against invoices.', to: '/accounting/receipts', key: 'acc_payments', icon: 'handCoins' },
  { title: 'Payments', description: 'Money paid to vendors against purchases.', to: '/accounting/payments', key: 'acc_payments', icon: 'creditCard' },
  { title: 'Expenses', description: 'Record operating expenses and bank charges.', to: '/accounting/expenses', key: 'acc_expenses', icon: 'receipt' },
  { title: 'Returns', description: 'Sale and purchase returns with cumulative quantity tracking.', to: '/accounting/returns', key: 'acc_returns', icon: 'rotateCcw' },
  { title: 'Journal Ledger', description: 'Transaction history for any account.', to: '/accounting/general-ledger', key: 'acc_general_ledger', icon: 'clipboardList' },
  { title: 'General Receipts', description: 'Record money received that is not a sale, plus every posted entry.', to: '/accounting/journal-entries', key: 'acc_journal_entries', icon: 'fileText' },
  { title: 'Profit & Loss', description: 'Revenue vs expenses for a date range.', to: '/accounting/profit-loss', key: 'acc_profit_loss', icon: 'chartLine' },
  { title: 'Loans', description: 'Money borrowed, repayments and interest.', to: '/accounting/loans', key: 'acc_loans', icon: 'landmark' },
  { title: 'Fixed Assets', description: 'Assets you own, depreciation and disposal.', to: '/accounting/assets', key: 'acc_assets', icon: 'building' },
  { title: 'Cash Flow', description: 'Cash and bank in and out for any date range.', to: '/accounting/cash-flow', key: 'acc_cash_flow', icon: 'arrowLeftRight' },
  { title: 'Balance Sheet', description: 'Assets, liabilities, and equity as of a date.', to: '/accounting/balance-sheet', key: 'acc_balance_sheet', icon: 'scale' },
]

type Overview = { totalReceivable: number; totalPayable: number; cashAndBankBalance: number; netIncomeThisMonth: number; netIncome?: number }

/** Accounting home: the four headline figures (for a period when dates are picked) and the way into each accounting screen. */
export function AccountingOverviewPage() {
  const { record } = useAuth()
  const admin = isAdmin(record)
  const canOverview = can(record, 'acc_overview:read')
  const [range, setRange] = useState({ from: '', to: '' })
  const q = useApiQuery<Overview>(canOverview ? '/accounting/reports/overview' : null, { ...(admin ? {} : { branchId: record?.branchId ?? undefined }), startDate: range.from || undefined, endDate: range.to || undefined })
  const o = q.data
  const ranged = !!(range.from || range.to)
  const stats: [string, number, string?][] = [
    ['Accounts Receivable', o?.totalReceivable ?? 0, '/accounting/customer-ledger?view=list&bal=1'],
    ['Accounts Payable', o?.totalPayable ?? 0, '/accounting/vendor-ledger?view=list&bal=1'],
    ['Cash + Bank', o?.cashAndBankBalance ?? 0],
    ['Net Income', o?.netIncome ?? o?.netIncomeThisMonth ?? 0],
  ]
  return (
    <section className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div><h1 className="text-xl font-semibold">Accounting</h1><p className="text-sm text-neutral-500">Double-entry ledger, payments, and financial statements.</p></div>
        {canOverview && <FilterToggle />}
      </div>
      {canOverview && (
        <>
          <FilterPanel activeCount={ranged ? 1 : 0}>
            <div className="grid grid-cols-2 gap-2">
              <input className={inputCls} type="date" aria-label="From date" value={range.from} max={range.to || undefined} onChange={(e) => setRange({ from: e.target.value, to: range.to && e.target.value > range.to ? e.target.value : range.to })} />
              <input className={inputCls} type="date" aria-label="To date" value={range.to} min={range.from || undefined} onChange={(e) => setRange({ ...range, to: e.target.value })} />
              <button className={`${btn} col-span-2`} disabled={!ranged} onClick={() => setRange({ from: '', to: '' })}>Clear filters</button>
            </div>
          </FilterPanel>
          <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />
          <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
            {stats.map(([k, v, href]) => {
              const body = <><dt className="text-xs uppercase tracking-wide text-neutral-500">{k}</dt><dd className="text-xl font-semibold tabular-nums">{wholeAmount(v)}</dd></>
              return href ? <Link key={k} to={href} className={cardCls}>{body}</Link> : <div key={k} className={cardCls}>{body}</div>
            })}
          </dl>
          <p className="text-xs text-neutral-500">{ranged ? 'Showing what moved within the selected dates.' : 'Totals to date. Pick dates to see a period.'}</p>
        </>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {LINKS.filter((l) => can(record, `${l.key}:read`)).map((l) => (
          <Link key={l.to} to={l.to} className={`${cardCls} block hover:bg-neutral-50 dark:hover:bg-neutral-900`}><CardIcon name={l.icon} className="mb-2 h-6 w-6 text-teal-700 dark:text-teal-300" /><p className="text-[15px] font-semibold">{l.title}</p><p className="text-neutral-500">{l.description}</p></Link>
        ))}
      </div>
    </section>
  )
}
