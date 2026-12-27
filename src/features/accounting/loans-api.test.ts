import { describe, expect, it } from 'vitest'
import { statementReport, dateWiseRows, loanEditProblem, loanTotals, paymentProblem, type Lender } from './loans-api'

const lender: Lender = {
  key: 'b1:ali', branchId: 'b1', name: 'Ali', loanCount: 2, totalBorrowed: 1500, principalRepaid: 400, interestPaid: 20, outstanding: 1100, status: 'ACTIVE',
  loans: [{ id: 'l1', loanDate: '2026-10-01T00:00:00', principal: 1000, method: 'CASH' }, { id: 'l2', loanDate: '2026-12-01T00:00:00', principal: 500, method: 'BANK' }],
  payments: [{ id: 'p1', date: '2026-11-01T00:00:00', principal: 400, interest: 20, method: 'CASH' }],
}

describe('loans (same rules as the web app)', () => {
  it('totals the lenders', () => {
    expect(loanTotals([lender, { ...lender, totalBorrowed: 100, principalRepaid: 0, interestPaid: 0, outstanding: 100 }])).toEqual({ lenders: 2, borrowed: 1600, paid: 400, remaining: 1200, interest: 20 })
  })
  it('refuses paying more than is remaining or nothing at all', () => {
    expect(paymentProblem(1100, 1200, 0)).toBe('too-much')
    expect(paymentProblem(1100, 0, 0)).toBe('empty')
    expect(paymentProblem(1100, 0, 5)).toBeNull()
    expect(paymentProblem(1100, 1100, 0)).toBeNull()
  })
  it('an edited loan cannot go below what was already repaid, or to nothing', () => {
    expect(loanEditProblem(300, 400)).toBe('too-low')
    expect(loanEditProblem(400, 400)).toBeNull()
    expect(loanEditProblem(1200, 400)).toBeNull()
    expect(loanEditProblem(0, 0)).toBe('empty')
  })
  it('lists events in date order with a running balance', () => {
    expect(dateWiseRows([lender]).map((r) => [r.type, r.balance])).toEqual([['Loan', 1000], ['Payment', 600], ['Loan', 1100]])
  })
  it('carries the balance in as an opening row when a start date is given', () => {
    const rows = dateWiseRows([lender], '2026-11-15')
    expect(rows.map((r) => [r.type, r.date, r.balance])).toEqual([['Opening balance', '2026-11-15', 600], ['Loan', '2026-12-01', 1100]])
    expect(dateWiseRows([lender], undefined, '2026-10-31').map((r) => r.type)).toEqual(['Loan'])
  })
  it('maps the statement to report columns', () => {
    const rep = statementReport(dateWiseRows([lender]), () => 'Main')
    expect(rep[0]).toEqual({ Date: '2026-10-01', Branch: 'Main', Lender: 'Ali', Type: 'Loan', Borrowed: '1000', Paid: '', Interest: '', Balance: '1000', Notes: '' })
    expect(rep[1]).toMatchObject({ Type: 'Payment', Paid: '400', Interest: '20', Balance: '600' })
  })
})
