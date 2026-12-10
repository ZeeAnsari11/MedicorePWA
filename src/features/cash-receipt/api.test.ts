import { describe, expect, it } from 'vitest'
import { amountError, lookupOf, normalizeTransactionNumber, rowErrorsOf, rowOfInvoice, runningBalances, transactionOf } from './api'
import { ApiError } from '@/api/client'

const inv = (over = {}) => ({ id: 'i1', invoiceNumber: '12', saleDate: '2026-12-01', customerId: 'c1', customerName: 'Ali', grandTotal: 1000, netTotal: 1000, received: 0, balance: 1000, payable: true, customerBalance: 5000, ...over })

describe('cash receipt rules (same as the web app)', () => {
  it('validates amount and difference against the balance', () => {
    expect(amountError('', 1000)).toBe('Enter an amount greater than 0')
    expect(amountError('0', 1000)).toBe('Enter an amount greater than 0')
    expect(amountError('1000.5', 2000)).toBe('Enter a whole number')
    expect(amountError('1001', 1000)).toBe('Cannot exceed the balance of 1000')
    expect(amountError('900', 1000, '200')).toBe('Amount plus difference cannot exceed the balance of 1000')
    expect(amountError('900', 1000, '-1')).toBe('Difference must be 0 or more')
    expect(amountError('900', 1000, '100')).toBeUndefined()
    expect(amountError('1000', 1000)).toBeUndefined()
  })

  it('running customer balance subtracts earlier rows of the same customer, difference included', () => {
    const a = rowOfInvoice(inv({ id: 'i1' }), '400', '100')
    const b = rowOfInvoice(inv({ id: 'i2' }), '200')
    const other = rowOfInvoice(inv({ id: 'i3', customerId: 'c2', customerBalance: 700 }), '50')
    expect(runningBalances([a, b, other])).toEqual([{ custBal: 5000, finalBal: 4500 }, { custBal: 4500, finalBal: 4300 }, { custBal: 700, finalBal: 650 }])
  })

  it('reads T-0001, t-1 and 1 as the same transaction; PT- for purchases', () => {
    expect(normalizeTransactionNumber('t-1')).toBe('T-0001')
    expect(normalizeTransactionNumber('12')).toBe('T-0012')
    expect(normalizeTransactionNumber('PT-7', 'purchase')).toBe('PT-0007')
    expect(normalizeTransactionNumber('abc')).toBeNull()
    expect(normalizeTransactionNumber('PT-7')).toBeNull()
  })

  it('maps the purchase API (vendors) to the sheet shapes', () => {
    expect(lookupOf({ id: 'p1', invoiceNumber: 'P-1', purchaseDate: '2026-12-01', vendorId: 'v1', vendorName: 'Acme', grandTotal: 10, netTotal: 9, paid: 4, balance: 5, payable: true, vendorBalance: 50 })).toMatchObject({ customerId: 'v1', customerName: 'Acme', received: 4, customerBalance: 50, saleDate: '2026-12-01' })
    const tx = transactionOf({ id: 't', transactionNumber: 'PT-0001', voucherNumber: 'V', branchId: 'b', version: 1, date: 'd', method: 'CASH', total: 5, rows: [{ entryId: 'e1', invoiceId: 'p1', invoiceNumber: 'P-1', vendorId: 'v1', vendorName: 'Acme', purchaseDate: 'd', vendorBalance: 50, voucherAmount: 9, paid: 4, balance: 5, amount: 5, paymentVoided: false }] })
    expect(tx.rows[0]).toMatchObject({ customerId: 'v1', customerName: 'Acme', received: 4, customerBalance: 50 })
  })

  it('reads failing rows from a rejected save', () => {
    expect(rowErrorsOf(new ApiError(400, 'bad', { errors: [{ invoiceId: 'i1', reason: 'Already paid' }] }))).toEqual([{ invoiceId: 'i1', reason: 'Already paid' }])
    expect(rowErrorsOf(new Error('x'))).toEqual([])
  })
})
