import { moneyAmount } from '@/lib/money'
import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router'
import { ApiError } from '@/api/client'
import { useDialogDraft } from '@/lib/form-draft'
import { DraftNotice } from '@/components/ui/DraftNotice'
import { useAuth } from '@/auth/auth-store'
import { can } from '@/auth/permissions'
import { DataNotice } from '@/components/ui/DataNotice'
import { btn, btnDanger, btnPrimary, cardCls, inputCls, Modal } from '@/components/ui/Modal'
import { FilterPanel, FilterToggle } from '@/components/ui/FilterPanel'
import { SearchSelect } from '@/components/ui/SearchSelect'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States'
import { useOnline } from '@/hooks/useOnline'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import { uuidv7 } from '@/sync/ids'
import type { PaymentMethod } from '../sales/api'
import { openPdf } from '../sales/openPdf'
import { useBranchChoice, useBranchScope } from '../shared/branch'
import { ALL, expenseLedgerQuery, filterExpenses, PAYMENT_METHOD_LABEL, periods, summarize, type Expense, type ExpenseCategory } from './expenses-api'
import { paymentAccountId, paymentAccounts, type Account } from './payments-api'
import { Select } from '@/components/ui/Select'

const money = moneyAmount
const todayIso = () => new Date().toISOString().slice(0, 10)
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
const METHODS: PaymentMethod[] = ['CASH', 'CARD', 'BANK_TRANSFER']

/** Segmented switch between the expense list and the category manager. */
function ExpenseNav() {
  const { pathname } = useLocation()
  return (
    <nav aria-label="Expense sections" className="inline-flex rounded-lg border border-neutral-300 p-0.5 dark:border-neutral-700">
      {[['/accounting/expenses', 'Expenses'], ['/accounting/expenses/categories', 'Categories']].map(([to, label]) => (
        <Link key={to} to={to} aria-current={pathname === to ? 'page' : undefined} className={`rounded-md px-4 py-1.5 text-sm ${pathname === to ? 'bg-teal-700 text-white' : ''}`}>{label}</Link>
      ))}
    </nav>
  )
}

export function ExpensesPage() {
  const { record } = useAuth()
  const scope = useBranchScope()
  const online = useOnline()
  const [params, setParams] = useSearchParams()
  const [recording, setRecording] = useState(false)
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null)
  const [queuedNote, setQueuedNote] = useState(false)
  const [detail, setDetail] = useState<Expense | null>(null)
  const [f, setF] = useState({ from: '', to: '', categoryId: ALL, subCategoryId: ALL, method: ALL })
  const [search, setSearch] = useState('')
  const [pdfError, setPdfError] = useState<string | null>(null)
  const q = useApiQuery<Expense[]>('/accounting/expenses', scope ? { branchId: scope } : undefined)
  const cats = useApiQuery<ExpenseCategory[]>('/accounting/expense-categories', scope ? { branchId: scope } : undefined)
  const expenses = q.data ?? []
  const categories = cats.data ?? []

  // Opened from a link elsewhere (?open=<id>), e.g. an invoice's difference.
  const openId = params.get('open')
  useEffect(() => {
    const linked = openId ? expenses.find((e) => e.id === openId) : undefined
    if (linked) { setDetail(linked); setParams({}, { replace: true }) }
  }, [openId, expenses]) // eslint-disable-line react-hooks/exhaustive-deps

  const presets = periods()
  const activePreset = presets.find((p) => p.from === f.from && p.to === f.to)?.key
  const filtersActive = !!f.from || !!f.to || f.categoryId !== ALL || f.subCategoryId !== ALL || f.method !== ALL
  const severalBranches = new Set(categories.map((c) => c.branchId)).size > 1
  const subOptions = categories.find((c) => c.id === f.categoryId)?.subCategories ?? []
  const filtered = useMemo(() => {
    const t = search.trim().toLowerCase()
    return filterExpenses(expenses, f).filter((e) => !t || [e.description, e.reference, e.categoryName, e.subCategoryName, e.expenseAccountName, e.paymentAccountName, String(e.expenseNumber ?? '')].some((v) => (v ?? '').toLowerCase().includes(t)))
  }, [expenses, f, search])
  const sum = useMemo(() => summarize(filtered), [filtered])

  const sheet = async () => {
    setPdfError(null)
    try { await openPdf(`/accounting/expenses/pdf?${expenseLedgerQuery({ branchId: scope, from: f.from, to: f.to, categoryId: f.categoryId === ALL ? undefined : f.categoryId, subCategoryId: f.subCategoryId === ALL ? undefined : f.subCategoryId, paymentMethod: f.method === ALL ? undefined : f.method })}`) } catch (e) { setPdfError((e as Error).message) }
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h1 className="text-xl font-semibold">Expenses</h1><p className="text-sm text-neutral-500">Everything you spend, by category and sub-category.</p></div>
        <FilterToggle />
      </div>
      <div className="flex gap-2">
        <div className="flex flex-1 flex-wrap gap-2 [&>*]:flex-1">
          {can(record, 'acc_expenses:create') && <button className={btnPrimary} onClick={() => setRecording(true)}>Record Expense</button>}
        </div>
      </div>
      <ExpenseNav />
      <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />
      {queuedNote && <p role="status" className="text-sm text-green-700 dark:text-green-400">Expense saved on this device. It is sent when you are back online and then appears in the list.</p>}
      {q.error && !q.data ? <ErrorState title="Failed to load expenses" detail={q.error.message} onRetry={() => void q.refresh()} />
        : q.loading && !q.data ? <LoadingState />
        : expenses.length === 0 ? <EmptyState title="No expenses yet" hint="Record rent, utility bills, salaries and other spending. Organise them with categories and sub-categories." />
        : (
          <>
            <dl className="grid grid-cols-2 gap-2 xl:grid-cols-4">
              {([['Total spent', money(sum.total), filtersActive ? 'Matching your filters' : 'All expenses'], ['Expenses', String(sum.count)], ['Average', money(sum.average), 'Per expense'], ['Top category', sum.topName ?? '—', sum.topAmount !== undefined ? money(sum.topAmount) : undefined]] as [string, string, string?][]).map(([k, v, h]) => (
                <div key={k} className={cardCls}><dt className="text-xs uppercase tracking-wide text-neutral-500">{k}</dt><dd className="truncate text-xl font-semibold tabular-nums">{v}</dd>{h && <p className="truncate text-xs text-neutral-500">{h}</p>}</div>
              ))}
            </dl>
            <FilterPanel activeCount={(filtersActive ? 1 : 0)}>
            <div className="flex flex-wrap gap-2">
              {presets.map((p) => <button key={p.key} aria-pressed={activePreset === p.key} className={`rounded-full border px-3 py-1 text-sm ${activePreset === p.key ? 'border-teal-700 bg-teal-700 text-white' : 'border-neutral-300 text-neutral-600 dark:border-neutral-700 dark:text-neutral-400'}`} onClick={() => setF({ ...f, from: p.from, to: p.to })}>{p.label}</button>)}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input className={`${inputCls} col-span-2`} type="search" aria-label="Search expenses" placeholder="Search expenses..." value={search} onChange={(e) => setSearch(e.target.value)} />
              <input className={inputCls} type="date" aria-label="From date" value={f.from} max={f.to || undefined} onChange={(e) => setF({ ...f, from: e.target.value, to: f.to && e.target.value > f.to ? e.target.value : f.to })} />
              <input className={inputCls} type="date" aria-label="To date" value={f.to} min={f.from || undefined} onChange={(e) => setF({ ...f, to: e.target.value })} />
              <Select className={inputCls} aria-label="Filter by Exp category" value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value, subCategoryId: ALL })}>
                <option value={ALL}>All Exp categories</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}{severalBranches && c.branchName ? ` · ${c.branchName}` : ''}</option>)}
              </Select>
              <Select className={inputCls} aria-label="Filter by Exp sub category" disabled={subOptions.length === 0} value={f.subCategoryId} onChange={(e) => setF({ ...f, subCategoryId: e.target.value })}>
                <option value={ALL}>All Exp sub categories</option>{subOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
              <Select className={inputCls} aria-label="Filter by payment method" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>
                <option value={ALL}>All methods</option>{Object.entries(PAYMENT_METHOD_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
              <button className={btn} disabled={!filtersActive} onClick={() => setF({ from: '', to: '', categoryId: ALL, subCategoryId: ALL, method: ALL })}>Clear filters</button>
              <button className={`${btn} col-span-2`} disabled={!online || filtered.length === 0} onClick={() => void sheet()}>Expense Sheet</button>
            </div>
            </FilterPanel>
            {pdfError && <p role="alert" className="text-sm text-red-600">{pdfError}</p>}
            <ul className="space-y-2">
              {filtered.map((e) => (
                <li key={e.id} className={cardCls}>
                  <button className="block w-full text-left" onClick={() => setDetail(e)}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-neutral-500">#{e.expenseNumber ?? '—'} · {new Date(e.expenseDate).toLocaleDateString()}</p>
                        <p><span className="rounded-full border border-neutral-300 px-2 text-xs dark:border-neutral-600">{e.categoryName ?? e.expenseAccountName ?? '—'}</span>{e.subCategoryName && <span className="ml-1 text-xs text-neutral-500">› {e.subCategoryName}</span>}</p>
                        <p>{e.description}</p>
                        {e.reference && <p className="text-xs text-neutral-500">Ref: {e.reference}</p>}
                        <p className="text-xs text-neutral-500">{e.source === 'CASH_RECEIPT' ? `Written off${e.invoiceNumber ? ` · ${e.invoiceNumber}` : ''}` : e.paymentMethod ? (PAYMENT_METHOD_LABEL[e.paymentMethod] ?? e.paymentMethod) : '—'}{e.paymentAccountName ? ` · ${e.paymentAccountName}` : ''}</p>
                      </div>
                      <b className="tabular-nums">{money(e.amount)}</b>
                    </div>
                  </button>
                </li>
              ))}
              {filtered.length === 0 && <EmptyState title="No expenses match these filters." />}
            </ul>
          </>
        )}
      {detail && <ExpenseDetail expense={detail} onClose={() => setDetail(null)} onEdit={can(record, 'acc_expenses:update') && detail.source !== 'CASH_RECEIPT' ? () => { setEditingExpense(detail); setDetail(null) } : undefined} />}
      {editingExpense && <ExpenseDialog defaultBranchId={scope} editing={editingExpense} onClose={() => setEditingExpense(null)} onQueued={() => setQueuedNote(true)} />}
      {recording && <ExpenseDialog defaultBranchId={scope} onClose={() => setRecording(false)} onQueued={() => setQueuedNote(true)} />}
    </section>
  )
}

function ExpenseDetail({ expense, onClose, onEdit }: { expense: Expense; onClose: () => void; onEdit?: () => void }) {
  const { record } = useAuth()
  const fields: [string, React.ReactNode][] = [
    ['Expense ID', expense.expenseNumber ?? '—'], ['Date', new Date(expense.expenseDate).toLocaleDateString()], ['Branch', (record?.branches ?? []).find((b) => b.id === expense.branchId)?.name ?? '—'],
    ['Exp Category', expense.categoryName ?? expense.expenseAccountName ?? '—'], ['Exp Sub Category', expense.subCategoryName ?? '—'], ['Amount', <b key="a" className="tabular-nums">{money(expense.amount)}</b>],
    expense.source === 'CASH_RECEIPT'
      ? ['Settled against', expense.invoiceNumber ? <span key="i">Invoice <Link className="text-teal-700 hover:underline dark:text-teal-300" to={`/sales?open=${expense.invoiceId ?? ''}`}>{expense.invoiceNumber}</Link> (cash receipt difference)</span> : 'Cash receipt difference']
      : ['Paid by', expense.paymentMethod ? (PAYMENT_METHOD_LABEL[expense.paymentMethod] ?? expense.paymentMethod) : '—'],
    ['Paid from', expense.paymentAccountName ?? '—'], ['Vendor', expense.vendorName ?? '—'], ['Reference', expense.reference || '—'],
  ]
  return (
    <Modal title={`Expense ${expense.expenseNumber ?? ''}`} onClose={onClose} footer={<>{onEdit && <button className={btnPrimary} onClick={onEdit}>Edit</button>}<button className={btn} onClick={onClose}>Close</button></>}>
      <p className="text-sm text-neutral-500">{expense.description}</p>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">{fields.map(([k, v]) => <div key={k}><dt className="text-neutral-500">{k}</dt><dd>{v}</dd></div>)}</dl>
    </Modal>
  )
}

/** Records one expense: where and when, what it was for (category, then optional sub-category), and how it was paid. */
function ExpenseDialog({ defaultBranchId, editing, onClose, onQueued }: { defaultBranchId: string | null; editing?: Expense; onClose: () => void; onQueued: () => void }) {
  const { record } = useAuth()
  const online = useOnline()
  const bc = useBranchChoice()
  const main = (record?.branches ?? []).find((b) => b.isMain && b.isActive) ?? bc.active[0]
  const [picked, setPicked] = useState(editing?.branchId ?? defaultBranchId ?? '')
  const branchId = editing?.branchId ?? bc.lockedBranchId ?? (picked || main?.id || '')
  const accounts = useApiQuery<Account[]>('/accounting/accounts')
  const cats = useApiQuery<ExpenseCategory[]>('/accounting/expense-categories')
  const [categoryId, setCategoryId] = useState(editing?.categoryId ?? '')
  const [subCategoryId, setSubCategoryId] = useState(editing?.subCategoryId ?? '')
  const [amount, setAmount] = useState(editing ? String(editing.amount) : '')
  const [expenseDate, setExpenseDate] = useState(editing ? editing.expenseDate.slice(0, 10) : todayIso())
  const [method, setMethod] = useState<PaymentMethod>(editing?.paymentMethod ?? 'CASH')
  const [paidFromPicked, setPaidFromPicked] = useState<string | null>(editing?.paymentAccountId ?? null)
  const [description, setDescription] = useState(editing?.description ?? '')
  const [reference, setReference] = useState(editing?.reference ?? '')
  const [quick, setQuick] = useState<{ kind: 'main' | 'sub' } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // One id per dialog: a retry or replay of this save can never record the expense twice.
  const [clientOpId] = useState(() => uuidv7())
  const canCreateCategory = can(record, 'acc_expense_categories:create')
  const draft = useDialogDraft('expense', !editing, { picked, categoryId, subCategoryId, amount, expenseDate, method, paidFromPicked, description, reference },
    (d) => { setPicked(d.picked); setCategoryId(d.categoryId); setSubCategoryId(d.subCategoryId); setAmount(d.amount); setExpenseDate(d.expenseDate); setMethod(d.method); setPaidFromPicked(d.paidFromPicked); setDescription(d.description); setReference(d.reference) },
    (d) => !d.categoryId && !d.amount && !d.description.trim() && !d.reference.trim())
  const discard = () => { draft.clear(); setPicked(defaultBranchId ?? ''); setCategoryId(''); setSubCategoryId(''); setAmount(''); setExpenseDate(todayIso()); setMethod('CASH'); setPaidFromPicked(null); setDescription(''); setReference('') }

  // Categories belong to a branch: the form offers only those of the branch the expense is recorded in.
  const mains = (cats.data ?? []).filter((c) => c.isActive && c.branchId === branchId)
  const mainCat = mains.find((c) => c.id === categoryId)
  const subs = (mainCat?.subCategories ?? []).filter((s) => s.isActive)
  const accts = paymentAccounts(accounts.data ?? [])
  // Cash pays from the Cash account, Card / Bank transfer from the Bank account, until the user picks another.
  const paidFrom = paidFromPicked ?? paymentAccountId(accounts.data ?? [], method)
  const amountNum = Number(amount) || 0
  // A legacy expense with no sub-category can be edited without picking one while its category is unchanged.
  const keepsLegacyCategory = !!editing && !editing.subCategoryId && categoryId === editing.categoryId
  const canSubmit = !!categoryId && (!!subCategoryId || keepsLegacyCategory) && amountNum > 0 && !!paidFrom && !!description.trim()

  const submit = async () => {
    setBusy(true); setError(null)
    try {
      if (editing) {
        // Edited in place on the server: the expense and its ledger entry take the new figures.
        const categoryChanged = categoryId !== (editing.categoryId ?? '') || subCategoryId !== (editing.subCategoryId ?? '')
        const r = await performWrite({
          label: `Edit expense ${editing.expenseNumber ?? ''} · ${money(amountNum)}`, type: 'expenses.update', entity: 'expenses', clientId: editing.id, replaySafe: true,
          request: { method: 'PATCH', path: `/accounting/expenses/${editing.id}`, body: { ...(categoryChanged && subCategoryId ? { categoryId, subCategoryId } : {}), amount: amountNum, expenseDate, paymentMethod: method, paymentAccountId: paidFrom, description: description.trim(), reference: reference.trim() } },
        })
        invalidateApi()
        if (r.status === 'queued') onQueued()
        onClose()
        return
      }
      const r = await performWrite({
        label: `Expense ${money(amountNum)} · ${description.trim()}`, type: 'expenses.create', entity: 'expenses', clientId: clientOpId, replaySafe: true,
        request: { method: 'POST', path: '/accounting/expenses', body: { clientOpId, branchId, categoryId, subCategoryId: subCategoryId || undefined, amount: amountNum, expenseDate, paymentMethod: method, paymentAccountId: paidFrom, description: description.trim(), reference: reference || undefined } },
      })
      draft.clear()
      invalidateApi()
      if (r.status === 'queued') onQueued()
      onClose()
    } catch (e) { setError(e instanceof ApiError ? e.message : (e as Error).message) } finally { setBusy(false) }
  }

  return (
    <Modal title={editing ? `Edit Expense ${editing.expenseNumber ?? ''}` : 'Record an Expense'} onClose={() => !busy && onClose()} wide footer={<><button className={btn} disabled={busy} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={!canSubmit || busy} onClick={() => void submit()}>{busy ? 'Saving...' : editing ? 'Save changes' : 'Record Expense'}</button></>}>
      {draft.resumed && !editing && <DraftNotice what="expense" onDiscard={discard} />}
      <p className="text-sm text-neutral-500">What was it for, how much, and where the money came from.</p>
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!online && <p className="text-xs text-neutral-500">You are offline. The expense is saved on this device and sent when you are back online.</p>}
      {editing && <p className="text-xs text-neutral-500">The expense and its ledger entry are updated in place; no reversal entry is created.</p>}
      <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Where &amp; when</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">Branch
          {editing || bc.lockedBranchId ? <input className={inputCls} readOnly disabled value={(record?.branches ?? []).find((b) => b.id === branchId)?.name ?? ''} /> : (
            <Select className={inputCls} aria-label="Branch" value={branchId} onChange={(e) => { setPicked(e.target.value); setCategoryId(''); setSubCategoryId('') }}>{bc.active.map((b) => <option key={b.id} value={b.id}>{b.isMain ? `${b.name} (Main)` : b.name}</option>)}</Select>
          )}
        </label>
        <label className="block text-sm">Date<input className={inputCls} type="date" value={expenseDate} onChange={(e) => setExpenseDate(e.target.value)} /></label>
      </div>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">What was it for</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="text-sm">Exp Category *
          <SearchSelect label="Exp Category" value={categoryId} options={mains.map((c) => ({ value: c.id, label: c.name }))} onChange={(id) => { setCategoryId(id); setSubCategoryId('') }} placeholder={branchId ? 'Select category' : 'Choose a branch first'} disabled={!branchId} />
          {canCreateCategory && branchId && <button type="button" className="mt-1 text-xs text-teal-700 underline dark:text-teal-300" onClick={() => setQuick({ kind: 'main' })}>+ New category</button>}
        </div>
        <div className="text-sm">Exp Sub Category *
          <SearchSelect label="Exp Sub Category" value={subCategoryId} options={subs.map((s) => ({ value: s.id, label: s.name }))} onChange={setSubCategoryId} placeholder={mainCat ? (subs.length ? 'Select sub-category' : 'Add one with "New sub-category"') : 'Choose a category first'} disabled={!mainCat} />
          {canCreateCategory && mainCat && <button type="button" className="mt-1 text-xs text-teal-700 underline dark:text-teal-300" onClick={() => setQuick({ kind: 'sub' })}>+ New sub-category</button>}
        </div>
      </div>
      <label className="block text-sm">Amount *<input className={`${inputCls} h-12 text-lg font-semibold tabular-nums`} type="number" inputMode="decimal" min="0" step="0.01" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      <label className="block text-sm">Description *<input className={inputCls} placeholder="What was this expense for?" value={description} onChange={(e) => setDescription(e.target.value)} /></label>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Payment</h3>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="group" aria-label="Payment method">
        {METHODS.map((m) => <button key={m} type="button" aria-pressed={method === m} className={method === m ? btnPrimary : btn} onClick={() => { setMethod(m); setPaidFromPicked(null) }}>{PAYMENT_METHOD_LABEL[m]}</button>)}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">Paid from *
          <Select className={inputCls} aria-label="Paid from" value={paidFrom} onChange={(e) => setPaidFromPicked(e.target.value)}><option value="">Select account</option>{accts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select>
        </label>
        <label className="block text-sm">Reference<input className={inputCls} placeholder="Optional (bill or receipt number)" value={reference} onChange={(e) => setReference(e.target.value)} /></label>
      </div>
      {quick && (
        <NameDialog title={quick.kind === 'main' ? 'New category' : `New sub-category of ${mainCat?.name}`} label="Name" submitLabel="Create" onClose={() => setQuick(null)}
          onSubmit={async (name) => {
            const r = await performWrite<{ id: string }>({ label: `Add category ${name}`, type: 'expense-categories.create', entity: 'expense-categories', request: { method: 'POST', path: '/accounting/expense-categories', body: { name, parentId: quick.kind === 'sub' ? categoryId : undefined, branchId: quick.kind === 'main' ? branchId : undefined } } })
            invalidateApi()
            if (r.status === 'done') { if (quick.kind === 'main') { setCategoryId(r.data.id); setSubCategoryId('') } else setSubCategoryId(r.data.id) }
          }} />
      )}
    </Modal>
  )
}

/** A name box in a small dialog (new / rename category). The error of a refused save stays in the dialog. */
function NameDialog({ title, label, initialName = '', submitLabel, description, extra, onSubmit, onClose }: { extra?: React.ReactNode; title: string; label: string; initialName?: string; submitLabel: string; description?: string; onSubmit: (name: string) => Promise<unknown>; onClose: () => void }) {
  const [name, setName] = useState(initialName)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const go = async () => {
    if (name.trim().length < 2) return setError(`${label} must be at least 2 characters`)
    setBusy(true); setError(null)
    try { await onSubmit(name.trim()); onClose() } catch (e) { setError(e instanceof ApiError ? e.message : (e as Error).message) } finally { setBusy(false) }
  }
  return (
    <Modal title={title} onClose={() => !busy && onClose()} footer={<><button className={btn} disabled={busy} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy} onClick={() => void go()}>{busy ? 'Saving...' : submitLabel}</button></>}>
      {description && <p className="text-sm text-neutral-500">{description}</p>}
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {extra}
      <label className="block text-sm">{label}<input className={inputCls} autoFocus maxLength={80} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void go() } }} /></label>
    </Modal>
  )
}

export function ExpenseCategoriesPage() {
  const { record } = useAuth()
  const scope = useBranchScope()
  const online = useOnline()
  const bc = useBranchChoice()
  const canCreate = can(record, 'acc_expense_categories:create')
  const canUpdate = can(record, 'acc_expense_categories:update')
  const canDelete = can(record, 'acc_expense_categories:delete')
  const q = useApiQuery<ExpenseCategory[]>('/accounting/expense-categories', scope ? { branchId: scope } : undefined)
  const categories = q.data ?? []
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [dialog, setDialog] = useState<{ type: 'new-main' } | { type: 'rename' | 'delete'; category: ExpenseCategory } | null>(null)
  const [newSub, setNewSub] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const severalBranches = new Set(categories.map((c) => c.branchId)).size > 1
  const selected = categories.find((c) => c.id === selectedId) ?? categories[0]
  const subs = selected?.subCategories ?? []

  const write = async (label: string, type: string, request: { method: 'POST' | 'PATCH' | 'DELETE'; path: string; body?: unknown }) => {
    const r = await performWrite<{ id: string }>({ label, type, entity: 'expense-categories', request })
    invalidateApi()
    return r
  }
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); setError(null); try { await fn() } catch (e) { setError(e instanceof ApiError ? e.message : (e as Error).message) } finally { setBusy(false) } }
  const addSub = () => selected && newSub.trim().length >= 2 && run(async () => { await write(`Add sub-category ${newSub.trim()}`, 'expense-categories.create', { method: 'POST', path: '/accounting/expense-categories', body: { name: newSub.trim(), parentId: selected.id } }); setNewSub('') })
  const toggle = (c: ExpenseCategory) => run(() => write(`${c.isActive ? 'Deactivate' : 'Activate'} ${c.name}`, 'expense-categories.update', { method: 'PATCH', path: `/accounting/expense-categories/${c.id}`, body: { isActive: !c.isActive } }))
  const sheet = (categoryId: string, subCategoryId?: string) => run(() => openPdf(`/accounting/expenses/pdf?${expenseLedgerQuery({ branchId: scope, categoryId, subCategoryId })}`))
  const main = (record?.branches ?? []).find((b) => b.isMain && b.isActive) ?? bc.active[0]
  const [newBranch, setNewBranch] = useState('')
  const newBranchId = bc.lockedBranchId ?? (newBranch || scope || main?.id || '')

  const RowActions = ({ c, system }: { c: ExpenseCategory; system?: boolean }) => system || (!canUpdate && !canDelete) ? null : (
    <span className="flex flex-wrap gap-1">
      {canUpdate && <button className={btn} disabled={busy} onClick={() => setDialog({ type: 'rename', category: c })}>Rename</button>}
      {canUpdate && <button className={btn} disabled={busy} onClick={() => void toggle(c)}>{c.isActive ? 'Deactivate' : 'Activate'}</button>}
      {canDelete && <button className={btn} disabled={busy} onClick={() => setDialog({ type: 'delete', category: c })}>Delete</button>}
    </span>
  )

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h1 className="text-xl font-semibold">Expenses</h1><p className="text-sm text-neutral-500">Group spending into categories, then break each into sub-categories.</p></div>
        {canCreate && <button className={btnPrimary} onClick={() => setDialog({ type: 'new-main' })}>New Category</button>}
      </div>
      <ExpenseNav />
      <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />
      {!online && <p className="text-xs text-neutral-500">You are offline. This is saved on this device and sent when you are back online.</p>}
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {q.error && !q.data ? <ErrorState title="Failed to load categories" detail={q.error.message} onRetry={() => void q.refresh()} />
        : q.loading && !q.data ? <LoadingState />
        : categories.length === 0 ? <EmptyState title="No categories yet" hint="Create a category such as Utility Bills or Salary, then add sub-categories like Electricity Bill or Ali Salary." />
        : (
          <div className="grid items-start gap-4 lg:grid-cols-[22rem_1fr]">
            <nav aria-label="Categories" className="space-y-2">
              {categories.map((c) => (
                <button key={c.id} type="button" onClick={() => setSelectedId(c.id)} aria-current={c.id === selected?.id ? 'true' : undefined} className={`flex w-full items-center gap-3 rounded-xl border p-3 text-left ${c.id === selected?.id ? 'border-teal-700 ring-1 ring-teal-700' : 'border-neutral-300 dark:border-neutral-700'} ${!c.isActive ? 'opacity-60' : ''}`}>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{c.name}{c.isSystem && <span className="ml-1 text-xs text-neutral-500" aria-label="Built-in">🔒</span>}</p>
                    <p className="truncate text-xs text-neutral-500">{c.subCategories?.length ? `${c.subCategories.length} sub-categor${c.subCategories.length === 1 ? 'y' : 'ies'}` : 'No sub-categories'}{severalBranches && c.branchName ? ` · ${c.branchName}` : ''}</p>
                  </div>
                  <div className="text-right"><p className="text-sm font-semibold tabular-nums">{money(c.totalAmount)}</p>{!c.isActive && <span className="text-xs text-neutral-500">Inactive</span>}</div>
                </button>
              ))}
            </nav>
            {selected && (
              <div className={`${cardCls} space-y-4`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="flex flex-wrap items-center gap-2 text-lg font-semibold">{selected.name}{selected.branchName && <span className="rounded-full border border-neutral-300 px-2 text-xs font-normal dark:border-neutral-600">{selected.branchName}</span>}{selected.isSystem && <span className="rounded-full border border-neutral-300 px-2 text-xs font-normal dark:border-neutral-600">Built-in</span>}{!selected.isActive && <span className="rounded-full bg-neutral-200 px-2 text-xs font-normal dark:bg-neutral-800">Inactive</span>}</h2>
                    <p className="text-sm text-neutral-500">{money(selected.totalAmount)} across {plural(selected.expenseCount, 'expense')}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <button className={btn} disabled={busy || !online} onClick={() => void sheet(selected.id)}>Expense Sheet</button>
                    <RowActions c={selected} system={selected.isSystem} />
                  </div>
                </div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Sub-categories</h3>
                {canCreate && selected.isActive && (
                  <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void addSub() }}>
                    <input className={inputCls} maxLength={80} aria-label="New sub-category name" placeholder={`Add a sub-category to ${selected.name}, e.g. ${selected.name === 'Salary' ? 'Ali Salary' : 'Electricity Bill'}`} value={newSub} onChange={(e) => setNewSub(e.target.value)} />
                    <button type="submit" className={btnPrimary} disabled={newSub.trim().length < 2 || busy}>Add</button>
                  </form>
                )}
                {subs.length === 0 ? <p className="rounded-lg border border-dashed border-neutral-300 px-4 py-6 text-center text-sm text-neutral-500 dark:border-neutral-700">No sub-categories yet. Expenses can still be recorded straight under {selected.name}.</p> : (
                  <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-300 dark:divide-neutral-800 dark:border-neutral-700">
                    {subs.map((s) => (
                      <li key={s.id} className={`space-y-2 px-3 py-3 ${!s.isActive ? 'opacity-60' : ''}`}>
                        <div className="flex flex-wrap items-center justify-between gap-2"><div className="min-w-0"><p className="truncate text-sm font-medium">{s.name}</p><p className="text-xs text-neutral-500">{plural(s.expenseCount, 'expense')} · {money(s.totalAmount)}</p></div>{!s.isActive && <span className="text-xs text-neutral-500">Inactive</span>}</div>
                        <div className="flex flex-wrap gap-1"><button className={btn} disabled={busy || !online} aria-label={`Expense sheet of ${s.name}`} onClick={() => void sheet(selected.id, s.id)}>Expense Sheet</button><RowActions c={s} system={s.isSystem} /></div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}

      {dialog?.type === 'new-main' && (
        <NameDialog title="New category" label="Category name" submitLabel="Create" description="For example Utility Bills or Salary. It belongs to one branch, and its sub-categories belong to the same branch. Its expenses show as a line on the Profit & Loss." extra={bc.canChoose && <label className="block text-sm">Branch <Select className={inputCls} aria-label="Category branch" value={newBranchId} onChange={(e) => setNewBranch(e.target.value)}>{bc.active.map((b) => <option key={b.id} value={b.id}>{b.isMain ? `${b.name} (Main)` : b.name}</option>)}</Select></label>} onClose={() => setDialog(null)}
          onSubmit={async (name) => { const r = await write(`Add category ${name}`, 'expense-categories.create', { method: 'POST', path: '/accounting/expense-categories', body: { name, branchId: newBranchId } }); if (r.status === 'done') setSelectedId(r.data.id) }} />
      )}
      {dialog?.type === 'rename' && (
        <NameDialog title={`Rename ${dialog.category.name}`} label="Name" initialName={dialog.category.name} submitLabel="Save" description={dialog.category.parentId ? undefined : 'The Profit & Loss line is renamed with it.'} onClose={() => setDialog(null)}
          onSubmit={(name) => write(`Rename ${dialog.category.name}`, 'expense-categories.update', { method: 'PATCH', path: `/accounting/expense-categories/${dialog.category.id}`, body: { name } })} />
      )}
      {dialog?.type === 'delete' && (
        <Modal title={`Delete ${dialog.category.name}?`} onClose={() => !busy && setDialog(null)} footer={<><button className={btn} disabled={busy} onClick={() => setDialog(null)}>Cancel</button><button className={btnDanger} disabled={busy || dialog.category.expenseCount > 0} onClick={() => void run(async () => { await write(`Delete ${dialog.category.name}`, 'expense-categories.delete', { method: 'DELETE', path: `/accounting/expense-categories/${dialog.category.id}` }); if (dialog.category.id === selected?.id) setSelectedId(null); setDialog(null) })}>{busy ? 'Deleting...' : 'Delete'}</button></>}>
          <p className="text-sm text-neutral-500">{dialog.category.expenseCount > 0 ? `${plural(dialog.category.expenseCount, 'expense')} use it, so it can't be deleted. Deactivate it instead to stop using it for new expenses.` : 'This cannot be undone.'}</p>
        </Modal>
      )}
    </section>
  )
}
