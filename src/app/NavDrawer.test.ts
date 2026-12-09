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
})
