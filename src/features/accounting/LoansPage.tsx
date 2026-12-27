import { FilterPanel, FilterToggle } from '@/components/ui/FilterPanel'
import { moneyAmount } from '@/lib/money'
import { useMemo, useState } from 'react'
import { ApiError } from '@/api/client'
import { useDialogDraft } from '@/lib/form-draft'
import { DraftNotice } from '@/components/ui/DraftNotice'
import { useAuth } from '@/auth/auth-store'
import { can } from '@/auth/permissions'
import { DataNotice } from '@/components/ui/DataNotice'
import { btn, btnPrimary, cardCls, inputCls, Modal } from '@/components/ui/Modal'
import { SearchSelect } from '@/components/ui/SearchSelect'
import { ReportButton } from '@/components/ui/ReportButton'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States'
import { useOnline } from '@/hooks/useOnline'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import { useBranchChoice, useBranchScope } from '../shared/branch'
import { dateWiseRows, statementReport, FUNDS_LABEL, loanEditProblem, loanTotals, paymentProblem, type FundsAccount, type Lender, type LenderPayment, type LoanEntry } from './loans-api'
import { Select } from '@/components/ui/Select'

const money = moneyAmount
const todayIso = () => new Date().toISOString().slice(0, 10)
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString()
const errText = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error).message)

function Funds({ label, value, onChange }: { label: string; value: FundsAccount; onChange: (v: FundsAccount) => void }) {
  return <label className="block text-sm">{label}<Select className={inputCls} value={value} onChange={(e) => onChange(e.target.value as FundsAccount)}><option value="CASH">Cash</option><option value="BANK">Bank</option></Select></label>
}

export function LoansPage() {
  const { record } = useAuth()
  const scope = useBranchScope()
  const canCreate = can(record, 'acc_loans:create')
  const canEditLoan = can(record, 'acc_loans:update')
  const [editing, setEditing] = useState<{ loan: LoanEntry; lenderKey: string } | null>(null)
  const [editingPayment, setEditingPayment] = useState<{ payment: LenderPayment; lenderKey: string } | null>(null)
  const q = useApiQuery<Lender[]>('/accounting/lenders', scope ? { branchId: scope } : undefined)
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)
  const [paying, setPaying] = useState<Lender | null>(null)
  const [viewingKey, setViewingKey] = useState<string | null>(null)
  const branchName = (id: string) => (record?.branches ?? []).find((b) => b.id === id)?.name ?? ''
  const lenders = q.data ?? []
  const shown = useMemo(() => { const t = search.trim().toLowerCase(); return lenders.filter((l) => !t || l.name.toLowerCase().includes(t) || branchName(l.branchId).toLowerCase().includes(t)) }, [lenders, search]) // eslint-disable-line react-hooks/exhaustive-deps
  const t = loanTotals(shown)
  const viewing = lenders.find((l) => l.key === viewingKey) ?? null

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h1 className="text-xl font-semibold">Loans</h1><p className="text-sm text-neutral-500">Money you borrowed from each lender, what you have paid back, and what is left.</p></div>
        <FilterToggle />
      </div>
      <div className="flex gap-2">
        <div className="flex flex-1 flex-wrap gap-2 [&>*]:flex-1">
          <ReportButton title="Loans" subtitle="By date" totalColumns={['Borrowed', 'Paid', 'Interest']}
            summary={[['Lenders', t.lenders], ['Total borrowed', money(t.borrowed)], ['Paid', money(t.paid)], ['Remaining', money(t.remaining)], ['Interest paid', money(t.interest)]]}
            rows={statementReport(dateWiseRows(shown), (name) => { const l = shown.find((x) => x.name === name); return l ? branchName(l.branchId) : '' })} />
          {canCreate && <button className={btnPrimary} onClick={() => setAdding(true)}>Record Loan</button>}
        </div>
      </div>
      <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />
      {q.error && !q.data ? <ErrorState title="Failed to load loans" detail={q.error.message} onRetry={() => void q.refresh()} />
        : q.loading && !q.data ? <LoadingState />
        : (
          <>
            <dl className="grid grid-cols-2 gap-2 xl:grid-cols-5">
              {([['Lenders', String(t.lenders)], ['Total borrowed', money(t.borrowed)], ['Paid', money(t.paid)], ['Remaining', money(t.remaining), 'Owed (Loans Payable)'], ['Interest paid', money(t.interest), 'Shown in Profit & Loss']] as [string, string, string?][]).map(([k, v, h]) => <div key={k} className={cardCls}><dt className="text-xs uppercase tracking-wide text-neutral-500">{k}</dt><dd className="text-lg font-semibold tabular-nums">{v}</dd>{h && <p className="text-xs text-neutral-500">{h}</p>}</div>)}
            </dl>
            <FilterPanel activeCount={search ? 1 : 0}>
              <input className={inputCls} type="search" aria-label="Search lenders" placeholder="Search lenders..." value={search} onChange={(e) => setSearch(e.target.value)} />
            </FilterPanel>
            {shown.length === 0 ? <EmptyState title="No loans yet. Use Record Loan." /> : (
              <ul className="space-y-2">
                {shown.map((l) => (
                  <li key={l.key} className={cardCls}>
                    <button className="block w-full text-left" onClick={() => setViewingKey(l.key)}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0"><p className="text-[15px] font-semibold">{l.name}</p><p className="text-neutral-500">{branchName(l.branchId)} · {l.loanCount} loan{l.loanCount === 1 ? '' : 's'}</p><p className="text-xs text-neutral-500">Borrowed {money(l.totalBorrowed)} · Paid {money(l.principalRepaid)} · Interest {money(l.interestPaid)}</p></div>
                        <div className="text-right"><b className="tabular-nums">{money(l.outstanding)}</b><p className="text-xs text-neutral-500">{l.status}</p></div>
                      </div>
                    </button>
                    {l.outstanding > 0.005 && <button className={`${btn} mt-2`} disabled={!canCreate} onClick={() => setPaying(l)}>Record payment</button>}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      {adding && <NewLoan defaultBranchId={scope} onClose={() => setAdding(false)} />}
      {viewing && <LenderDetail lender={viewing} branchName={branchName} canPay={canCreate} onEditPayment={canEditLoan ? (payment) => { setEditingPayment({ payment, lenderKey: viewing.key }); setViewingKey(null) } : undefined} onEditLoan={canEditLoan ? (loan) => { setEditing({ loan, lenderKey: viewing.key }); setViewingKey(null) } : undefined} onClose={() => setViewingKey(null)} onPay={(l) => { setViewingKey(null); setPaying(l) }} />}
      {editingPayment && <EditPayment payment={editingPayment.payment} onClose={() => { setViewingKey(editingPayment.lenderKey); setEditingPayment(null) }} />}
      {editing && <EditLoan loan={editing.loan} onClose={() => { setViewingKey(editing.lenderKey); setEditing(null) }} />}
      {paying && <Pay lender={paying} onClose={() => setPaying(null)} />}
    </section>
  )
}

function NewLoan({ defaultBranchId, onClose }: { defaultBranchId: string | null; onClose: () => void }) {
  const { record } = useAuth()
  const online = useOnline()
  const bc = useBranchChoice()
  const main = (record?.branches ?? []).find((b) => b.isMain && b.isActive) ?? bc.active[0]
  const [picked, setPicked] = useState(defaultBranchId ?? '')
  const branchId = bc.lockedBranchId ?? (picked || main?.id || '')
  const lenders = useApiQuery<Lender[]>('/accounting/lenders')
  const [lender, setLender] = useState('')
  const [newLender, setNewLender] = useState<string | null>(null)
  const [principal, setPrincipal] = useState('')
  const [loanDate, setLoanDate] = useState(todayIso())
  const [method, setMethod] = useState<FundsAccount>('CASH')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const draft = useDialogDraft('loan', true, { picked, lender, principal, loanDate, method, notes },
    (d) => { setPicked(d.picked); setLender(d.lender); setPrincipal(d.principal); setLoanDate(d.loanDate); setMethod(d.method); setNotes(d.notes) },
    (d) => !d.lender.trim() && !d.principal && !d.notes.trim())
  const discard = () => { draft.clear(); setPicked(defaultBranchId ?? ''); setLender(''); setPrincipal(''); setLoanDate(todayIso()); setMethod('CASH'); setNotes('') }
  // A lender belongs to one branch: only the chosen branch's lenders are offered.
  const branchLenders = (lenders.data ?? []).filter((l) => l.branchId === branchId)
  const canSave = !!branchId && lender.trim() !== '' && Number(principal) > 0

  const save = async () => {
    setBusy(true); setError(null)
    try {
      await performWrite({ label: `Loan ${money(Number(principal))} from ${lender.trim()}`, type: 'loans.create', entity: 'loans', request: { method: 'POST', path: '/accounting/loans', body: { branchId, lender: lender.trim(), principal: Number(principal), loanDate, method, notes: notes.trim() || undefined } } })
      draft.clear(); invalidateApi(); onClose()
    } catch (e) { setError(errText(e)) } finally { setBusy(false) }
  }
  return (
    <Modal title="Record a Loan" onClose={() => !busy && onClose()} footer={<><button className={btn} disabled={busy} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={!canSave || busy} onClick={() => void save()}>{busy ? 'Saving...' : 'Record Loan'}</button></>}>
      {draft.resumed && <DraftNotice what="loan" onDiscard={discard} />}
      <p className="text-sm text-neutral-500">Money you borrowed. It goes into Cash or Bank and is owed as Loans Payable.</p>
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!online && <p className="text-xs text-neutral-500">You are offline. This is saved on this device and sent when you are back online.</p>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-sm">Branch
          {bc.lockedBranchId ? <input className={inputCls} readOnly disabled value={(record?.branches ?? []).find((b) => b.id === branchId)?.name ?? ''} /> : <Select className={inputCls} aria-label="Branch" value={branchId} onChange={(e) => { setPicked(e.target.value); setLender('') }}>{bc.active.map((b) => <option key={b.id} value={b.id}>{b.isMain ? `${b.name} (Main)` : b.name}</option>)}</Select>}
        </label>
        <div className="text-sm">Lender
          <SearchSelect label="Lender" value={lender} options={branchLenders.map((l) => ({ value: l.name, label: l.name }))} onChange={setLender} disabled={!branchId} placeholder={branchLenders.length ? 'Select lender' : 'Add one with "New lender"'} />
          <button type="button" className="mt-1 text-xs text-teal-700 underline dark:text-teal-300" onClick={() => setNewLender('')}>+ New lender</button>
        </div>
        <label className="block text-sm">Amount borrowed<input className={inputCls} type="number" inputMode="decimal" min="0" step="0.01" value={principal} onChange={(e) => setPrincipal(e.target.value)} /></label>
        <Funds label="Received in" value={method} onChange={setMethod} />
        <label className="block text-sm">Date<input className={inputCls} type="date" value={loanDate} onChange={(e) => setLoanDate(e.target.value)} /></label>
        <label className="block text-sm">Notes<input className={inputCls} placeholder="Optional" value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
      </div>
      {newLender !== null && <NewLender branchId={branchId} initialName={newLender} onClose={() => setNewLender(null)} onCreated={(name) => { setLender(name); setNewLender(null) }} />}
    </Modal>
  )
}

/** Quick-create over the Record Loan form. */
function NewLender({ branchId, initialName, onClose, onCreated }: { branchId: string; initialName: string; onClose: () => void; onCreated: (name: string) => void }) {
  const [name, setName] = useState(initialName)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    setBusy(true); setError(null)
    try {
      const r = await performWrite<{ name: string }>({ label: `Lender ${name.trim()}`, type: 'lenders.create', entity: 'lenders', request: { method: 'POST', path: '/accounting/lenders', body: { name: name.trim(), branchId } } })
      invalidateApi(); onCreated(r.status === 'done' ? r.data.name : name.trim())
    } catch (e) { setError(errText(e)) } finally { setBusy(false) }
  }
  return (
    <Modal title="New lender" onClose={() => !busy && onClose()} footer={<><button className={btn} disabled={busy} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={name.trim() === '' || busy} onClick={() => void save()}>{busy ? 'Saving...' : 'Create lender'}</button></>}>
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      <label className="block text-sm">Name<input className={inputCls} autoFocus placeholder="Bank or person" value={name} onChange={(e) => setName(e.target.value)} /></label>
    </Modal>
  )
}

/** One lender: every loan taken, every payment made, what is left, and a statement for any dates. */
function LenderDetail({ lender, branchName, canPay, onClose, onPay, onEditLoan, onEditPayment }: { lender: Lender; branchName: (id: string) => string; canPay: boolean; onClose: () => void; onPay: (l: Lender) => void; onEditLoan?: (loan: LoanEntry) => void; onEditPayment?: (payment: LenderPayment) => void }) {
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [statement, setStatement] = useState(false)
  const rows = dateWiseRows([lender], from || undefined, to || undefined)
  return (
    <Modal title={`${lender.name} · ${branchName(lender.branchId)}`} onClose={onClose} wide footer={<><button className={btn} onClick={onClose}>Close</button>{lender.outstanding > 0.005 && <button className={btnPrimary} disabled={!canPay} onClick={() => onPay(lender)}>Record payment</button>}</>}>
      <dl className="grid grid-cols-2 gap-2">
        {([['Total borrowed', lender.totalBorrowed, `${lender.loanCount} loan${lender.loanCount === 1 ? '' : 's'}`], ['Paid', lender.principalRepaid], ['Interest paid', lender.interestPaid], ['Remaining', lender.outstanding]] as [string, number, string?][]).map(([k, v, h]) => <div key={k} className={cardCls}><dt className="text-xs uppercase tracking-wide text-neutral-500">{k}</dt><dd className="text-lg font-semibold tabular-nums">{money(v)}</dd>{h && <p className="text-xs text-neutral-500">{h}</p>}</div>)}
      </dl>
      <h3 className="text-sm font-semibold">Loans taken</h3>
      <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-300 text-sm dark:divide-neutral-800 dark:border-neutral-700">
        {lender.loans.length === 0 && <li className="px-3 py-2 text-neutral-500">No loans yet.</li>}
        {lender.loans.map((l) => <li key={l.id} className="flex items-center justify-between gap-2 px-3 py-2"><span className="min-w-0">{fmtDate(l.loanDate)} · {FUNDS_LABEL[l.method]}{l.notes ? ` · ${l.notes}` : ''}</span><span className="flex shrink-0 items-center gap-2"><b className="tabular-nums">{money(l.principal)}</b>{onEditLoan && <button className={btn} onClick={() => onEditLoan(l)}>Edit</button>}</span></li>)}
      </ul>
      <h3 className="text-sm font-semibold">Payments made</h3>
      <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-300 text-sm dark:divide-neutral-800 dark:border-neutral-700">
        {lender.payments.length === 0 && <li className="px-3 py-2 text-neutral-500">No payments yet.</li>}
        {lender.payments.map((p) => <li key={p.id} className="flex items-center justify-between gap-2 px-3 py-2"><span className="min-w-0">{fmtDate(p.date)} · {FUNDS_LABEL[p.method]}{p.interest > 0 ? ` · interest ${money(p.interest)}` : ''}{p.notes ? ` · ${p.notes}` : ''}</span><span className="flex shrink-0 items-center gap-2"><b className="tabular-nums">{money(p.principal)}</b>{onEditPayment && <button className={btn} onClick={() => onEditPayment(p)}>Edit</button>}</span></li>)}
      </ul>
      <div className="flex gap-2">
        <button className={btn} onClick={() => setStatement((s) => !s)}>{statement ? 'Hide statement' : 'Statement by date'}</button>
        <ReportButton title={`Loan - ${lender.name}`} subtitle={from || to ? `${from || 'start'} to ${to || 'today'}` : 'All dates'} info={[`Lender: ${lender.name}`]} totalColumns={['Borrowed', 'Paid', 'Interest']}
          rows={statementReport(rows, () => branchName(lender.branchId))} />
      </div>
      {statement && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <input className={inputCls} type="date" aria-label="From date" max={to || undefined} value={from} onChange={(e) => setFrom(e.target.value)} />
            <input className={inputCls} type="date" aria-label="To date" min={from || undefined} value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-300 text-sm dark:divide-neutral-800 dark:border-neutral-700">
            {rows.length === 0 && <li className="px-3 py-2 text-neutral-500">Nothing in these dates.</li>}
            {rows.map((r, i) => <li key={i} className="flex justify-between gap-2 px-3 py-2"><span>{r.date} · {r.type}{r.borrowed ? ` · borrowed ${money(r.borrowed)}` : ''}{r.paid ? ` · paid ${money(r.paid)}` : ''}{r.interest ? ` · interest ${money(r.interest)}` : ''}</span><b className="tabular-nums">{money(r.balance)}</b></li>)}
          </ul>
        </div>
      )}
    </Modal>
  )
}

/** Edits a payment to a lender in place: its repayments and their ledger entries take the new figures. */
function EditPayment({ payment, onClose }: { payment: LenderPayment; onClose: () => void }) {
  const online = useOnline()
  const [principal, setPrincipal] = useState(String(payment.principal))
  const [interest, setInterest] = useState(String(payment.interest))
  const [date, setDate] = useState(payment.date.slice(0, 10))
  const [method, setMethod] = useState<FundsAccount>(payment.method)
  const [notes, setNotes] = useState(payment.notes ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const canSave = (Number(principal) || 0) + (Number(interest) || 0) > 0 && date !== ''
  const save = async () => {
    setBusy(true); setError(null)
    try {
      await performWrite({
        label: `Edit payment ${money(Number(principal) || 0)}`, type: 'lender-payments.update', entity: 'loans', clientId: payment.id, replaySafe: true,
        request: { method: 'PATCH', path: `/accounting/lenders/payments/${encodeURIComponent(payment.id)}`, body: { date, principal: Number(principal) || 0, interest: Number(interest) || 0, method, notes: notes.trim() } },
      })
      invalidateApi(); onClose()
    } catch (e) { setError(errText(e)) } finally { setBusy(false) }
  }
  return (
    <Modal title="Edit Payment" onClose={() => !busy && onClose()} footer={<><button className={btn} disabled={busy} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={!canSave || busy} onClick={() => void save()}>{busy ? 'Saving...' : 'Save changes'}</button></>}>
      <p className="text-sm text-neutral-500">The payment and its ledger entries are updated in place; no reversal entry is created. A changed amount is spread over the loans it already covered.</p>
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!online && <p className="text-xs text-neutral-500">You are offline. The change is saved on this device and sent when you are back online.</p>}
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-sm">Amount paid<input className={inputCls} type="number" inputMode="decimal" min="0" step="0.01" value={principal} onChange={(e) => setPrincipal(e.target.value)} /></label>
        <label className="block text-sm">Interest paid<input className={inputCls} type="number" inputMode="decimal" min="0" step="0.01" placeholder="0" value={interest} onChange={(e) => setInterest(e.target.value)} /></label>
      </div>
      <Funds label="Paid from" value={method} onChange={setMethod} />
      <label className="block text-sm">Date<input className={inputCls} type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      <label className="block text-sm">Notes<input className={inputCls} placeholder="Optional" value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
    </Modal>
  )
}

/** Edits a loan in place: the loan and its ledger entry take the new figures. */
function EditLoan({ loan, onClose }: { loan: LoanEntry; onClose: () => void }) {
  const online = useOnline()
  const [lender, setLender] = useState(loan.lender ?? '')
  const [principal, setPrincipal] = useState(String(loan.principal))
  const [loanDate, setLoanDate] = useState(loan.loanDate.slice(0, 10))
  const [method, setMethod] = useState<FundsAccount>(loan.method)
  const [notes, setNotes] = useState(loan.notes ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const repaid = loan.principalRepaid ?? 0
  const lenderLocked = (loan.repayments?.length ?? 0) > 0
  const problem = loanEditProblem(Number(principal), repaid)
  const canSave = problem === null && lender.trim() !== '' && loanDate !== ''
  const save = async () => {
    setBusy(true); setError(null)
    try {
      await performWrite({
        label: `Edit loan ${loan.loanNumber ?? ''} · ${money(Number(principal))}`, type: 'loans.update', entity: 'loans', clientId: loan.id, replaySafe: true,
        request: { method: 'PATCH', path: `/accounting/loans/${loan.id}`, body: { lender: lender.trim(), principal: Number(principal), loanDate, method, notes: notes.trim() } },
      })
      invalidateApi(); onClose()
    } catch (e) { setError(errText(e)) } finally { setBusy(false) }
  }
  return (
    <Modal title={`Edit Loan${loan.loanNumber ? ` #${loan.loanNumber}` : ''}`} onClose={() => !busy && onClose()} footer={<><button className={btn} disabled={busy} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={!canSave || busy} onClick={() => void save()}>{busy ? 'Saving...' : 'Save changes'}</button></>}>
      <p className="text-sm text-neutral-500">The loan and its ledger entry are updated in place; no reversal entry is created.</p>
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!online && <p className="text-xs text-neutral-500">You are offline. The change is saved on this device and sent when you are back online.</p>}
      <label className="block text-sm">Lender<input className={inputCls} value={lender} disabled={lenderLocked} onChange={(e) => setLender(e.target.value)} />{lenderLocked && <span className="text-xs text-neutral-500">Fixed: this loan already has repayments.</span>}</label>
      <label className="block text-sm">Amount borrowed<input className={inputCls} type="number" inputMode="decimal" min="0" step="0.01" value={principal} onChange={(e) => setPrincipal(e.target.value)} />{problem === 'too-low' && <span role="alert" className="text-xs text-red-600 dark:text-red-400">{money(repaid)} was already repaid, so the amount cannot be lower.</span>}</label>
      <Funds label="Received in" value={method} onChange={setMethod} />
      <label className="block text-sm">Date<input className={inputCls} type="date" value={loanDate} onChange={(e) => setLoanDate(e.target.value)} /></label>
      <label className="block text-sm">Notes<input className={inputCls} placeholder="Optional" value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
    </Modal>
  )
}

/** A payment to a lender; it clears their oldest loans first. */
function Pay({ lender, onClose }: { lender: Lender; onClose: () => void }) {
  const online = useOnline()
  const [principal, setPrincipal] = useState('')
  const [interest, setInterest] = useState('')
  const [date, setDate] = useState(todayIso())
  const [method, setMethod] = useState<FundsAccount>('CASH')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const problem = paymentProblem(lender.outstanding, Number(principal) || 0, Number(interest) || 0)
  const save = async () => {
    setBusy(true); setError(null)
    try {
      await performWrite({ label: `Payment to ${lender.name}`, type: 'lenders.pay', entity: 'lenders', request: { method: 'POST', path: '/accounting/lenders/payments', body: { lender: lender.name, branchId: lender.branchId, date, principal: Number(principal) || 0, interest: Number(interest) || 0, method, notes: notes.trim() || undefined } } })
      invalidateApi(); onClose()
    } catch (e) { setError(errText(e)) } finally { setBusy(false) }
  }
  return (
    <Modal title={`Record payment to ${lender.name}`} onClose={() => !busy && onClose()} footer={<><button className={btn} disabled={busy} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={problem !== null || busy} onClick={() => void save()}>{busy ? 'Saving...' : 'Record payment'}</button></>}>
      <p className="text-sm text-neutral-500">Remaining: {money(lender.outstanding)}. The payment clears the oldest loans first; interest is an expense.</p>
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!online && <p className="text-xs text-neutral-500">You are offline. This is saved on this device and sent when you are back online.</p>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-sm">Amount paid<input className={inputCls} type="number" inputMode="decimal" min="0" step="0.01" value={principal} onChange={(e) => setPrincipal(e.target.value)} />{problem === 'too-much' && <span className="text-xs text-red-600">More than is remaining.</span>}</label>
        <label className="block text-sm">Interest paid<input className={inputCls} type="number" inputMode="decimal" min="0" step="0.01" placeholder="0" value={interest} onChange={(e) => setInterest(e.target.value)} /></label>
        <Funds label="Paid from" value={method} onChange={setMethod} />
        <label className="block text-sm">Date<input className={inputCls} type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label className="block text-sm sm:col-span-2">Notes<input className={inputCls} placeholder="Optional" value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
      </div>
    </Modal>
  )
}
