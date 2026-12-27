import JsBarcode from 'jsbarcode'
import { useEffect, useRef, useState } from 'react'
import { btn, btnPrimary, inputCls, Modal } from '@/components/ui/Modal'
import type { ProductRow } from './api'
import { Select } from '@/components/ui/Select'

type Format = 'CODE128' | 'EAN13'

/** Web rule: EAN-13 needs 12 or 13 digits; CODE128 takes any text. */
export function barcodeProblem(format: Format, value: string): string | null {
  if (!value.trim()) return 'This product has no barcode. Edit the product to add one.'
  if (format === 'EAN13' && !/^\d{12,13}$/.test(value.trim())) return "EAN-13 needs a 12 or 13 digit numeric barcode — this value doesn't qualify. Use Code 128 instead, or set a numeric barcode on the product."
  return null
}

/** Label sheet printed with the browser's print dialog (works offline). */
export function BarcodeDialog({ product, onClose }: { product: ProductRow; onClose: () => void }) {
  const [format, setFormat] = useState<Format>('CODE128')
  const [count, setCount] = useState('8')
  const refs = useRef<(SVGSVGElement | null)[]>([])
  // As on the web: a product without a barcode gets labels that encode its internal id.
  const usingFallback = !(product.barcode ?? '').trim()
  const value = usingFallback ? product.id : (product.barcode ?? '').trim()
  const problem = barcodeProblem(format, value)
  const n = Math.min(60, Math.max(1, Math.floor(Number(count) || 1)))

  useEffect(() => {
    if (problem) return
    refs.current.forEach((el) => {
      if (!el) return
      try {
        JsBarcode(el, value, { format, displayValue: true, fontSize: 12, height: 40, margin: 4 })
      } catch {
        /* an invalid value is reported through `problem` for known cases */
      }
    })
  }, [format, value, n, problem])

  return (
    <Modal title={`Print barcode labels — ${product.name}`} onClose={onClose} wide footer={<><button className={btn} onClick={onClose}>Close</button><button className={btnPrimary} disabled={!!problem} onClick={() => window.print()}>Print</button></>}>
      <p className="text-sm">{product.name}{value && <span className="text-neutral-500"> · {value}</span>}</p>
      <div className="flex gap-3">
        <label className="block flex-1 text-sm">Format
          <Select className={inputCls} value={format} onChange={(e) => setFormat(e.target.value as Format)}>
            <option value="CODE128">Code 128</option>
            <option value="EAN13">EAN-13 (12 digits)</option>
          </Select>
        </label>
        <label className="block w-36 text-sm">Number of labels
          <input className={inputCls} type="number" min={1} max={60} value={count} onChange={(e) => setCount(e.target.value)} />
        </label>
      </div>
      {usingFallback && <p role="status" className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-100">This product has no barcode set — labels will encode its internal product ID instead.</p>}
      {problem ? <p role="alert" className="text-sm text-red-600 dark:text-red-400">{problem}</p> : (
        <div data-print-area className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {Array.from({ length: n }, (_, i) => (
            <div key={i} className="rounded border border-neutral-200 p-1 text-center text-xs dark:border-neutral-700">
              <div className="truncate">{product.name}</div>
              <svg ref={(el) => { refs.current[i] = el }} className="mx-auto" />
            </div>
          ))}
        </div>
      )}
    </Modal>
  )
}
