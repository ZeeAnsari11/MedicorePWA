import { describe, expect, it } from 'vitest'
import { configBranchId, cpSettings, daysValid, expirySettings, percentValid } from './config-api'

describe('configurations (same rules as the web app)', () => {
  it('defaults to on, 15% and 30 days', () => {
    expect(cpSettings()).toEqual({ enabled: true, percent: 15 })
    expect(expirySettings()).toEqual({ enabled: true, days: 30 })
    expect(cpSettings({ id: 'b', name: 'B', cpPercentEnabled: false, cpPercent: 0 })).toEqual({ enabled: false, percent: 0 })
    expect(expirySettings({ id: 'b', name: 'B', expiryAlertDays: 60 })).toEqual({ enabled: true, days: 60 })
  })
  it('validates the percentage (0-100) and days (whole 1-365)', () => {
    expect(percentValid('0')).toBe(true); expect(percentValid('100')).toBe(true); expect(percentValid('12.5')).toBe(true)
    expect(percentValid('')).toBe(false); expect(percentValid('101')).toBe(false); expect(percentValid('-1')).toBe(false)
    expect(daysValid('1')).toBe(true); expect(daysValid('365')).toBe(true)
    expect(daysValid('0')).toBe(false); expect(daysValid('366')).toBe(false); expect(daysValid('1.5')).toBe(false); expect(daysValid('')).toBe(false)
  })
  it('picks the branch: admin choice or main, otherwise the user own', () => {
    const bs = [{ id: 'a', name: 'A' }, { id: 'm', name: 'M', isMain: true }]
    expect(configBranchId(true, null, bs)).toBe('m')
    expect(configBranchId(true, 'a', bs)).toBe('a')
    expect(configBranchId(true, null, [{ id: 'a', name: 'A' }])).toBe('a')
    expect(configBranchId(true, null, [])).toBeNull()
    expect(configBranchId(false, 'a', bs, 'own')).toBe('own')
  })
})
