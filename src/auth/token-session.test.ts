import { beforeEach, describe, expect, it } from 'vitest'
import { isUsable, loadToken, saveToken, tokenExpiry } from './token-session'

const jwt = (exp: number) => `h.${btoa(JSON.stringify({ exp }))}.s`
const inFuture = (s: number) => Math.floor(Date.now() / 1000) + s

describe('session token', () => {
  beforeEach(() => localStorage.clear())
  it('reads the expiry and rejects tokens that are expired, almost expired or unreadable', () => {
    expect(tokenExpiry(jwt(123))).toBe(123)
    expect(tokenExpiry('garbage')).toBeNull()
    expect(isUsable(jwt(inFuture(3600)))).toBe(true)
    expect(isUsable(jwt(inFuture(10)))).toBe(false)
    expect(isUsable(jwt(inFuture(-5)))).toBe(false)
    expect(isUsable('garbage')).toBe(false)
  })
  it('survives a refresh or a closed app while valid, and is dropped once expired or cleared', () => {
    const good = jwt(inFuture(3600))
    saveToken(good)
    expect(loadToken()).toBe(good)
    saveToken(jwt(inFuture(-5)))
    expect(loadToken()).toBeNull()
    expect(localStorage.length).toBe(0) // the stale one is removed
    saveToken(good); saveToken(null)
    expect(loadToken()).toBeNull()
  })
})
