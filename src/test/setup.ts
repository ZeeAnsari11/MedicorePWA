import '@testing-library/jest-dom/vitest'
import 'fake-indexeddb/auto'
import { configure } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// UI tests wait for data that arrives asynchronously; a busy machine (all files run in parallel) needs more than 1s.
configure({ asyncUtilTimeout: 5000 })

// The PWA register module is virtual (only exists in Vite builds); stub it for all tests.
vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: () => ({
    needRefresh: [false, vi.fn()],
    offlineReady: [false, vi.fn()],
    updateServiceWorker: vi.fn(),
  }),
}))

// jsdom exposes only part of WebCrypto; PBKDF2 (PIN) needs the full Node implementation.
import { webcrypto } from 'node:crypto'
Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true })

// jsdom has no canvas; barcode drawing is not what these tests check.
vi.mock('jsbarcode', () => ({ default: vi.fn() }))

// Drafts of unfinished forms live in localStorage; one test's draft must not resume in the next.
afterEach(() => { try { localStorage.clear() } catch { /* ignore */ } })
