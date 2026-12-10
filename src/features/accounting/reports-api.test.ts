import { describe, expect, it } from 'vitest'
import { balanceSheetSides, bracket, breakdownTotals, cashFlowSides, profitPercent, statementQuery, type Breakdown, type CashFlow } from './reports-api'

describe('accounting reports (same rules as the web app)', () => {
  it('splits cash flow into receipts and payments, largest first', () => {
    const row = (label: string, inflow: number, outflow: number) => ({ sourceType: label, label, inflow, outflow, net: inflow - outflow })
    const cf = { sections: [{ section: 'OPERATING', label: 'Op', rows: [row('a', 10, 0), row('b', 50, 0), row('c', 0, 7), row('d', 5, 9)] }] } as unknown as CashFlow
    const s = cashFlowSides(cf)
    expect(s.receipts.map((r) => r.label)).toEqual(['b', 'a', 'd'])
    expect(s.payments.map((r) => r.label)).toEqual(['d', 'c'])
  })

  it('formats profit percent and bracketed negatives', () => {
    expect(profitPercent(194, 1000)).toBe('19.4%')
    expect(profitPercent(5, 0)).toBe('—')
    expect(bracket(-1234.4)).toBe('(1234)')
    expect(bracket(-0.2)).toBe('0')
    expect(bracket(99.6)).toBe('100')
  })

  it('uses server totals when all rows are shown, else sums the shown rows', () => {
    const r = (k: string, n: number) => ({ key: k, label: k, invoices: 1, netUnits: n, netSales: n * 10, cogs: n * 6, grossProfit: n * 4 })
    const b: Breakdown = { rows: [r('a', 1), r('b', 2)], totals: { invoices: 2, netUnits: 3, netSales: 30, cogs: 18, grossProfit: 12 } }
    expect(breakdownTotals(b, b.rows)).toMatchObject({ invoices: '2', netSales: 30, allShown: true })
    expect(breakdownTotals(b, [b.rows[1]])).toEqual({ invoices: '—', netUnits: 2, netSales: 20, cogs: 12, grossProfit: 8, allShown: false })
  })

  it('builds the statement query', () => {
    expect(statementQuery({ branchId: 'b', from: '2026-12-01', to: '2026-12-09', manufacturerId: 'm', excludeReturns: true })).toBe('from=2026-12-01&to=2026-12-09&branchId=b&manufacturerId=m&excludeReturns=true')
    expect(statementQuery({ from: 'a', to: 'b', excludeReturns: false })).toBe('from=a&to=b')
  })
})

describe('balance sheet sides', () => {
  const sheet = {
    assets: [{ accountId: 'a1', accountCode: '1000', accountName: 'Cash', amount: 500 }, { accountId: 'a2', accountCode: '1500', accountName: 'Fixed Assets', amount: 300 }],
    totalAssets: 800,
    liabilities: [{ accountId: 'l1', accountCode: '2000', accountName: 'Accounts Payable', amount: 200 }, { accountId: 'l2', accountCode: '2300', accountName: 'Loans Payable', amount: 100 }],
    totalLiabilities: 300,
    equity: [{ accountId: 'e1', accountCode: '3000', accountName: 'Owner Capital', amount: 400 }],
    totalEquity: 400,
    netIncome: 100,
    isBalanced: true,
  }
  it('puts assets on the left under current and fixed, liabilities and equity on the right', () => {
    const s = balanceSheetSides(sheet)
    expect(s.left.map((g) => g.title)).toEqual(['Current Assets', 'Fixed Assets'])
    expect(s.right.map((g) => g.title)).toEqual(['Current Liabilities', 'Long-term Liabilities', 'Equity'])
    expect(s.right[2].rows.map((r) => r.name)).toEqual(['Owner Capital', 'Net income (current period)'])
  })
  it('both sides total the same when the books balance', () => {
    const s = balanceSheetSides(sheet)
    expect(s.leftTotal).toBe(800)
    expect(s.rightTotal).toBe(800)
  })
})
