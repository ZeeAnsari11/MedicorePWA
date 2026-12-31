import { describe, expect, it } from 'vitest'
import { NO_CITY_FILTER, NO_TERRITORY_FILTER, presetRange, supplyInvoicesPath, supplyLedgerPath, supplyProblem, territoriesOfCities } from './supply'

const ok = { branchId: 'b1', ready: true, cities: 1, territories: 1, manufacturerCount: 0, manufacturers: 0, invoiceFrom: '', invoiceTo: '', range: { from: '2026-12-01', to: '2026-12-09' } }

describe('supply reports (same rules as the web)', () => {
  it('territories follow the ticked cities, with "no territory" last', () => {
    const places = [{ city: 'Kasur', territory: 'Kangan Pur' }, { city: 'Lahore', territory: 'Model Town' }, { city: '', territory: 'Orphan' }]
    expect(territoriesOfCities(['Kasur'], places)).toEqual(['Kangan Pur', NO_TERRITORY_FILTER])
    expect(territoriesOfCities([NO_CITY_FILTER], places)).toEqual(['Orphan', NO_TERRITORY_FILTER])
  })

  it('weeks run Monday to today', () => {
    expect(presetRange('week', new Date(2026, 11, 9))).toEqual({ from: '2026-12-07', to: '2026-12-09' }) // Wed 9 Dec 2026
    expect(presetRange('month', new Date(2026, 11, 9))).toEqual({ from: '2026-12-01', to: '2026-12-09' })
  })

  it('explains what blocks a sheet', () => {
    expect(supplyProblem(ok)).toBeNull()
    expect(supplyProblem({ ...ok, branchId: null })).toMatch(/Choose a branch/)
    expect(supplyProblem({ ...ok, range: { from: '2026-12-09', to: '2026-12-01' } })).toBe('"From" is after "To".')
    expect(supplyProblem({ ...ok, range: { from: '2026-01-01', to: '2026-12-01' } })).toMatch(/at most 62 days/)
    expect(supplyProblem({ ...ok, invoiceFrom: '9', invoiceTo: '3' })).toBe('Invoice "from" is after "to".')
    // An invoice range picks the invoices by itself, so the period is not checked.
    expect(supplyProblem({ ...ok, invoiceFrom: '1', range: { from: '', to: '' } })).toBeNull()
  })

  it('sends the walk-in exclusion only when it is on', () => {
    expect(supplyInvoicesPath({ branchId: 'b1' })).toBe('/reports/supply-invoices?branchId=b1')
    expect(supplyInvoicesPath({ branchId: 'b1', excludeWalkIn: true })).toBe('/reports/supply-invoices?branchId=b1&excludeWalkIn=true')
  })

  it('sends arrays comma-joined, as the API expects', () => {
    expect(supplyLedgerPath({ branchId: 'b1', city: ['A', 'B'], from: '2026-12-01' })).toBe('/reports/supply-ledger?from=2026-12-01&branchId=b1&city=A%2CB')
  })
})
