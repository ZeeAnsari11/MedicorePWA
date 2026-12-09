import type { PaymentMethod } from '../sales/api'

export type Expense = {
  id: string; branchId?: string; source?: 'CASH_RECEIPT'; invoiceNumber?: string; invoiceId?: string; expenseNumber?: number
  expenseAccountId: string; expenseAccountName?: string; categoryId?: string; categoryName?: string; subCategoryId?: string; subCategoryName?: string
  amount: number; expenseDate: string; paymentMethod?: PaymentMethod; paymentAccountId?: string; paymentAccountName?: string
  vendorId?: string; vendorName?: string; description: string; reference?: string
}
export type ExpenseCategory = {
  id: string; name: string; parentId: string | null; branchId: string; branchName?: string; accountId?: string; isSystem?: boolean; isActive: boolean
  expenseCount: number; totalAmount: number; subCategories?: ExpenseCategory[]
}

export const PAYMENT_METHOD_LABEL: Record<string, string> = { CASH: 'Cash', CARD: 'Card', BANK_TRANSFER: 'Bank transfer', CREDIT: 'Credit' }
export const ALL = '__all__'

const dayISO = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export function periods(now = new Date()) {
  return [
    { key: 'all', label: 'All time', from: '', to: '' },
    { key: 'month', label: 'This month', from: dayISO(new Date(now.getFullYear(), now.getMonth(), 1)), to: dayISO(now) },
    { key: '30d', label: 'Last 30 days', from: dayISO(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29)), to: dayISO(now) },
  ]
}

export type ExpenseFilter = { from: string; to: string; categoryId: string; subCategoryId: string; method: string }
export const filterExpenses = (expenses: Expense[], f: ExpenseFilter) =>
  expenses.filter((e) => {
    const day = e.expenseDate.slice(0, 10)
    if (f.from && day < f.from) return false
    if (f.to && day > f.to) return false
    if (f.categoryId !== ALL && e.categoryId !== f.categoryId) return false
    if (f.subCategoryId !== ALL && e.subCategoryId !== f.subCategoryId) return false
    if (f.method !== ALL && e.paymentMethod !== f.method) return false
    return true
  })

export function summarize(list: Expense[]) {
  const total = list.reduce((s, e) => s + e.amount, 0)
  const byCategory = new Map<string, number>()
  for (const e of list) { const n = e.categoryName ?? e.expenseAccountName ?? 'Uncategorised'; byCategory.set(n, (byCategory.get(n) ?? 0) + e.amount) }
  const [topName, topAmount] = [...byCategory.entries()].sort((a, b) => b[1] - a[1])[0] ?? []
  return { total, count: list.length, average: list.length ? total / list.length : 0, topName, topAmount }
}

/** Query string of the Expense Sheet PDF: the filters the Expenses page applies (or one category / sub-category). */
export function expenseLedgerQuery(p: { branchId?: string | null; from?: string; to?: string; categoryId?: string; subCategoryId?: string; paymentMethod?: string }): string {
  const q = new URLSearchParams()
  if (p.branchId) q.set('branchId', p.branchId)
  if (p.from) q.set('from', p.from)
  if (p.to) q.set('to', p.to)
  if (p.categoryId) q.set('categoryId', p.categoryId)
  if (p.subCategoryId) q.set('subCategoryId', p.subCategoryId)
  if (p.paymentMethod) q.set('paymentMethod', p.paymentMethod)
  return q.toString()
}
