import { describe, expect, it } from 'vitest'
import { ALL, expenseLedgerQuery, filterExpenses, periods, summarize, type Expense } from './expenses-api'

const e = (o: Partial<Expense> = {}): Expense => ({ id: 'e', expenseAccountId: 'a', amount: 100, expenseDate: '2026-12-05T00:00:00Z', description: 'x', categoryId: 'c1', categoryName: 'Rent', paymentMethod: 'CASH', ...o })
const none = { from: '', to: '', categoryId: ALL, subCategoryId: ALL, method: ALL }

describe('expenses (same rules as the web app)', () => {
  it('filters by day, category, sub-category and method', () => {
    const list = [e(), e({ id: '2', expenseDate: '2026-11-01T00:00:00Z', categoryId: 'c2' }), e({ id: '3', subCategoryId: 's1', paymentMethod: 'CARD' })]
    expect(filterExpenses(list, none)).toHaveLength(3)
    expect(filterExpenses(list, { ...none, from: '2026-12-01' }).map((x) => x.id)).toEqual(['e', '3'])
    expect(filterExpenses(list, { ...none, to: '2026-11-30' }).map((x) => x.id)).toEqual(['2'])
    expect(filterExpenses(list, { ...none, categoryId: 'c2' }).map((x) => x.id)).toEqual(['2'])
    expect(filterExpenses(list, { ...none, subCategoryId: 's1' }).map((x) => x.id)).toEqual(['3'])
    expect(filterExpenses(list, { ...none, method: 'CARD' }).map((x) => x.id)).toEqual(['3'])
  })

  it('summarises total, count, average and the top category', () => {
    const s = summarize([e({ amount: 100 }), e({ amount: 50, categoryName: 'Salary' }), e({ amount: 60 })])
    expect(s).toMatchObject({ total: 210, count: 3, average: 70, topName: 'Rent', topAmount: 160 })
    expect(summarize([])).toMatchObject({ total: 0, count: 0, average: 0, topName: undefined })
  })

  it('has the web presets', () => {
    expect(periods(new Date(2026, 11, 9)).map((p) => [p.key, p.from, p.to])).toEqual([['all', '', ''], ['month', '2026-12-01', '2026-12-09'], ['30d', '2026-11-10', '2026-12-09']])
  })

  it('builds the Expense Sheet query from the filters', () => {
    expect(expenseLedgerQuery({ branchId: 'b1', from: '2026-12-01', categoryId: 'c1', paymentMethod: 'CASH' })).toBe('branchId=b1&from=2026-12-01&categoryId=c1&paymentMethod=CASH')
    expect(expenseLedgerQuery({})).toBe('')
  })
})
