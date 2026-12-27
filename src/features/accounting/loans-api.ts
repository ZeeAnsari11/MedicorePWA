import { moneyAmount } from '@/lib/money'
export type FundsAccount = 'CASH' | 'BANK'
export type LoanEntry = { id: string; loanNumber?: number; lender?: string; loanDate: string; principal: number; method: FundsAccount; notes?: string; principalRepaid?: number; repayments?: unknown[] }
export type LenderPayment = { id: string; date: string; principal: number; interest: number; method: FundsAccount; notes?: string }
export type Lender = {
  key: string; branchId: string; name: string; loanCount: number; totalBorrowed: number; principalRepaid: number; interestPaid: number; outstanding: number
  status: 'ACTIVE' | 'PAID'; loans: LoanEntry[]; payments: LenderPayment[]
}
export const FUNDS_LABEL: Record<FundsAccount, string> = { CASH: 'Cash', BANK: 'Bank' }

export function loanTotals(list: Lender[]) {
  const sum = (pick: (l: Lender) => number) => list.reduce((n, l) => n + pick(l), 0)
  return { lenders: list.length, borrowed: sum((l) => l.totalBorrowed), paid: sum((l) => l.principalRepaid), remaining: sum((l) => l.outstanding), interest: sum((l) => l.interestPaid) }
}

/** A loan's amount cannot go below what was already repaid; its lender cannot change once a repayment exists. */
export const loanEditProblem = (principal: number, repaid: number): 'too-low' | 'empty' | null =>
  !(principal > 0) ? 'empty' : principal < repaid - 0.005 ? 'too-low' : null

/** More than is remaining cannot be paid back; some principal or interest must be paid. */
export const paymentProblem = (outstanding: number, principal: number, interest: number): 'too-much' | 'empty' | null =>
  principal > outstanding + 0.005 ? 'too-much' : principal + interest > 0 ? null : 'empty'

export type StatementRow = { date: string; lender: string; type: 'Opening balance' | 'Loan' | 'Payment'; borrowed: number; paid: number; interest: number; balance: number; note: string }
const dateKey = (iso: string) => new Date(iso).toLocaleDateString('en-CA')

/** Every borrowing and payment in date order with each lender's running balance. The balance runs over everything; only events inside from..to are listed, after an opening-balance row. */
export function dateWiseRows(lenders: Lender[], from?: string, to?: string): StatementRow[] {
  const events = lenders.flatMap((l) => [
    ...l.loans.map((x) => ({ lender: l, at: x.loanDate, order: 0, type: 'Loan' as const, borrowed: x.principal, paid: 0, interest: 0, note: x.notes ?? '' })),
    ...l.payments.map((p) => ({ lender: l, at: p.date, order: 1, type: 'Payment' as const, borrowed: 0, paid: p.principal, interest: p.interest, note: p.notes ?? '' })),
  ])
  events.sort((a, b) => dateKey(a.at).localeCompare(dateKey(b.at)) || a.order - b.order || a.lender.name.localeCompare(b.lender.name))
  const balance = new Map<string, number>()
  const opening = new Map<string, number>()
  const listed: typeof events = []
  for (const e of events) {
    const d = dateKey(e.at)
    if (from && d < from) balance.set(e.lender.key, (balance.get(e.lender.key) ?? 0) + e.borrowed - e.paid)
    else if (!to || d <= to) { if (!opening.has(e.lender.key)) opening.set(e.lender.key, balance.get(e.lender.key) ?? 0); listed.push(e) }
  }
  for (const l of lenders) if (!opening.has(l.key) && (balance.get(l.key) ?? 0) !== 0) opening.set(l.key, balance.get(l.key) ?? 0)
  const openingRows: StatementRow[] = from ? lenders.filter((l) => (opening.get(l.key) ?? 0) !== 0).map((l) => ({ date: from, lender: l.name, type: 'Opening balance', borrowed: 0, paid: 0, interest: 0, balance: opening.get(l.key) ?? 0, note: '' })) : []
  const running = new Map(opening)
  const rows = listed.map((e): StatementRow => {
    const next = (running.get(e.lender.key) ?? 0) + e.borrowed - e.paid
    running.set(e.lender.key, next)
    return { date: dateKey(e.at), lender: e.lender.name, type: e.type, borrowed: e.borrowed, paid: e.paid, interest: e.interest, balance: next, note: e.note }
  })
  return [...openingRows, ...rows]
}

/** Statement rows as the Download Report columns (whole amounts, blank when nil), like the web. */
export function statementReport(rows: StatementRow[], branchName: (lenderName: string) => string) {
  const money = moneyAmount
  return rows.map((r) => ({ Date: r.date, Branch: branchName(r.lender), Lender: r.lender, Type: r.type, Borrowed: r.borrowed ? money(r.borrowed) : '', Paid: r.paid ? money(r.paid) : '', Interest: r.interest ? money(r.interest) : '', Balance: money(r.balance), Notes: r.note }))
}
