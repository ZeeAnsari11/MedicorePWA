import { describe, expect, it } from 'vitest'
import { canOpenHref, csv, dashboardAccess, dashboardPresets, isTodayPeriod, summaryRange } from './dashboard-api'

describe('dashboard (same rules as the web app)', () => {
  it('has the web periods, this month by default', () => {
    expect(dashboardPresets(new Date(2026, 11, 9)).map((p) => [p.key, p.from, p.to])).toEqual([
      ['today', '2026-12-09', '2026-12-09'], ['month', '2026-12-01', '2026-12-31'], ['lastMonth', '2026-11-01', '2026-11-30'], ['year', '2026-01-01', '2026-12-31'],
    ])
  })
  it('covers whole local days', () => {
    const r = summaryRange('2026-12-01', '2026-12-02')
    expect(new Date(r.todayStart).getHours()).toBe(0)
    expect(new Date(r.todayEnd).getHours()).toBe(23)
    expect(new Date(r.todayEnd).getTime()).toBeGreaterThan(new Date(r.todayStart).getTime())
  })
  it('reads today only while the period is today', () => {
    expect(isTodayPeriod('2026-12-09', '2026-12-09', '2026-12-09')).toBe(true)
    expect(isTodayPeriod('2026-12-01', '2026-12-31', '2026-12-09')).toBe(false)
    expect(isTodayPeriod()).toBe(true)
  })
  it('shows sections by permission', () => {
    const has = (k: string) => ['dashboard:read', 'sales:read', 'reports:read'].includes(k)
    expect(dashboardAccess(has)).toEqual({ summary: true, accounting: false, sales: true, inventory: false })
    expect(canOpenHref(() => true, '/administration/branches')).toBe(true)
    expect(canOpenHref((k) => k === 'customers:read', '/customers')).toBe(true)
    expect(canOpenHref((k) => k === 'customers:read', '/vendors')).toBe(false)
  })
  it('quotes csv cells', () => {
    expect(csv([{ A: 'x"y', B: 1 }])).toBe('A,B\n"x""y","1"')
    expect(csv([])).toBe('')
  })
})
