import { describe, expect, it } from 'vitest'
import { csvText, esc, reportHtml, slug, totalsRow } from './report-export'

describe('report export (same output as the web Download Report)', () => {
  it('builds a Total row formatted like the column it adds up', () => {
    const rows = [{ Name: 'A', Amount: '1,200', Qty: 2, Fee: '1.50' }, { Name: 'B', Amount: '300', Qty: 3, Fee: '2.25' }]
    expect(totalsRow(rows, ['Amount', 'Qty', 'Fee'])).toEqual({ Name: 'Total', Amount: '1,500', Qty: 5, Fee: '3.75' })
    expect(totalsRow(rows, undefined)).toBeNull()
    expect(totalsRow([], ['Amount'])).toBeNull()
  })
  it('quotes csv cells and slugs the file name', () => {
    expect(csvText([{ A: 'x"y', B: 1 }, { A: null, B: 2 }])).toBe('"A","B"\n"x""y","1"\n"","2"')
    expect(csvText([])).toBe('')
    expect(slug('Cash Flow — Nov 2026')).toBe('cash-flow-nov-2026')
  })
  it('escapes html and right-aligns number columns in the printout', () => {
    expect(esc('<b>&')).toBe('&lt;b&gt;&amp;')
    const html = reportHtml('T <x>', { business: 'Biz', period: 'All dates', branch: 'Main', info: ['Status: Active'], preparedBy: 'ali' }, [['Total', 5]], [{ Name: 'A', Amount: '10' }], { Name: 'Total', Amount: '10' })
    expect(html).toContain('T &lt;x&gt;')
    expect(html).toContain('<th class="n">Amount</th>')
    expect(html).toContain('<th>Name</th>')
    expect(html).toContain('Prepared By: ali')
    expect(html).toContain('<tfoot>')
  })

  it('prints the branch logo top-left when there is one, and none otherwise', () => {
    const head = { business: 'Demo Pharmacy', period: 'All dates', branch: 'Main Branch', info: [], preparedBy: 'admin' }
    const withLogo = reportHtml('Inventory', { ...head, logo: 'data:image/png;base64,AAAA' }, undefined, [{ A: 1 }], null)
    expect(withLogo).toContain('<img src="data:image/png;base64,AAAA"')
    expect(reportHtml('Inventory', head, undefined, [{ A: 1 }], null)).not.toContain('<img')
  })
})
