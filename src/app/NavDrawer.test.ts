import { describe, expect, it } from 'vitest'
import { visibleSections } from './NavDrawer'

describe('menu sections', () => {
  it('lists only what the user may open, in the web sidebar order', () => {
    const has = (k: string) => ['customers:read', 'acc_expenses:read', 'ssr:read'].includes(k)
    const s = visibleSections(has)
    expect(s.map((x) => x.group)).toEqual(['Catalog & Masters', 'Reports & Insights', 'Finance & Accounting'])
    expect(s[0].items.map((i) => i.label)).toEqual(['Customers'])
    expect(s[2].items.map((i) => i.label)).toEqual(['Expenses'])
  })
  it('an empty permission set shows no section', () => {
    expect(visibleSections(() => false)).toEqual([])
  })
  it('orders the screens like the web sidebar', () => {
    const s = visibleSections(() => true)
    expect(s.find((x) => x.group === 'Operations')!.items.map((i) => i.label)).toEqual(['Sales', 'Pending Orders', 'Process Orders', 'Delivery Challan', 'Purchases', 'Inventory', 'Returns', 'Receipts & Payments', 'Receipts & Payments Log'])
    expect(s.find((x) => x.group === 'Catalog & Masters')!.items.slice(0, 3).map((i) => i.label)).toEqual(['Products', 'Manufacturers', 'Vendors'])
    expect(s.find((x) => x.group === 'Overview')!.items.map((i) => i.label)).toEqual(['Overview', 'Dashboard'])
  })
})
