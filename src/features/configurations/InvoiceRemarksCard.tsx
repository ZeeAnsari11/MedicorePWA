import { useEffect, useRef, useState } from 'react'
import { ApiError } from '@/api/client'
import { btn, btnPrimary, cardCls, inputCls } from '@/components/ui/Modal'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import type { ConfigBranch, InvoiceRemarksConfig } from './config-api'

/** Shrinks a scanned signature to a small JPEG on white (the API accepts about 90 KB), so any phone photo or scan can be picked. */
async function shrinkScan(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 400 / bitmap.width, 200 / bitmap.height)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.8)
}

type Props = { branchId: string | null; branch?: ConfigBranch; canEdit: boolean; online: boolean }

/** "Show Remarks on Sales Invoice": the switch (every customer of the branch), the Notes, the stamp wording and the scanned signature. */
export function InvoiceRemarksCard({ branchId, branch, canEdit, online }: Props) {
  const fileRef = useRef<HTMLInputElement>(null)
  const config = useApiQuery<InvoiceRemarksConfig>(branchId ? '/customers/invoice-remarks-config' : null, { branchId })
  const stamp = useApiQuery<{ dataUrl: string | null }>(branchId && branch?.hasStampImage ? `/branches/${branchId}/stamp-image` : null)
  const [notes, setNotes] = useState(branch?.invoiceNotes ?? '')
  const [remarks, setRemarks] = useState(branch?.invoiceRemarks ?? '')
  const [notes2, setNotes2] = useState(branch?.invoiceNotes2 ?? '')
  const [title, setTitle] = useState(branch?.stampTitle ?? '')
  const [name, setName] = useState(branch?.stampName ?? '')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  useEffect(() => { setNotes(branch?.invoiceNotes ?? ''); setRemarks(branch?.invoiceRemarks ?? ''); setNotes2(branch?.invoiceNotes2 ?? ''); setTitle(branch?.stampTitle ?? ''); setName(branch?.stampName ?? '') }, [branch?.invoiceNotes, branch?.invoiceRemarks, branch?.invoiceNotes2, branch?.stampTitle, branch?.stampName, branchId])
  const dirty = notes !== (branch?.invoiceNotes ?? '') || remarks !== (branch?.invoiceRemarks ?? '') || notes2 !== (branch?.invoiceNotes2 ?? '') || title !== (branch?.stampTitle ?? '') || name !== (branch?.stampName ?? '')
  const off = !canEdit || !branchId || !online || busy
  const c = config.data

  const run = async (key: string, label: string, request: { method: 'PATCH' | 'PUT' | 'DELETE'; path: string; body?: unknown }, ok: string) => {
    setBusy(true); setMessage(null)
    try { await performWrite({ label, type: `configurations.${key}`, entity: 'configurations', replaySafe: false, request }); invalidateApi(); setMessage({ ok: true, text: ok }) }
    catch (e) { setMessage({ ok: false, text: e instanceof ApiError ? e.message : (e as Error).message }) } finally { setBusy(false) }
  }

  return (
    <div className={`${cardCls} space-y-3`}>
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <p className="font-medium">Show Remarks on Sales Invoice</p>
          <p className="text-neutral-500">Prints Note 1, the Remarks (these and the sale's own), Note 2 and the pharmacist stamp at the bottom of every sale invoice of the selected branch. Turns the option on or off for every customer of the branch; a customer can still be switched off on its own.{c && c.total > 0 && c.branchEnabled && !c.allEnabled && <> On for {c.enabled} of {c.total} customers; the others were turned off one by one.</>}</p>
        </div>
        <input type="checkbox" role="switch" className="mt-1 size-6 shrink-0" aria-label="Show Remarks on Sales Invoice" checked={c?.branchEnabled ?? branch?.showInvoiceRemarks ?? true} disabled={off || config.loading}
          onChange={(e) => void run('invoice-remarks', 'Invoice remarks setting', { method: 'PATCH', path: '/customers/invoice-remarks-config', body: { branchId, enabled: e.target.checked } }, e.target.checked ? 'Turned on for every customer of this branch' : 'Turned off for every customer of this branch')} />
      </div>
      {message && <p role={message.ok ? 'status' : 'alert'} className={`text-sm ${message.ok ? 'text-green-700 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>{message.text}</p>}

      <label className="block text-sm font-medium">Note 1
        <textarea dir="auto" className={`${inputCls} min-h-24 font-normal`} disabled={off} maxLength={2000} placeholder="Printed first. One paragraph per line. Urdu is supported." value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <label className="block text-sm font-medium">Remarks
        <textarea dir="auto" className={`${inputCls} min-h-24 font-normal`} disabled={off} maxLength={2000} placeholder='Printed after the "Remarks:" label, before the remarks typed on the sale.' value={remarks} onChange={(e) => setRemarks(e.target.value)} />
      </label>
      <label className="block text-sm font-medium">Note 2
        <textarea dir="auto" className={`${inputCls} min-h-24 font-normal`} disabled={off} maxLength={2000} placeholder="Printed last (terms, expiry clause...). One paragraph per line." value={notes2} onChange={(e) => setNotes2(e.target.value)} />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-medium">Stamp title<input className={`${inputCls} font-normal`} disabled={off} maxLength={60} placeholder="PHARMACIST" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        <label className="block text-sm font-medium">Name under the stamp<input className={`${inputCls} font-normal`} disabled={off} maxLength={80} placeholder="Amina Akram" value={name} onChange={(e) => setName(e.target.value)} /></label>
      </div>
      <button className={btnPrimary} disabled={off || !dirty} onClick={() => void run('invoice-notes', 'Invoice notes', { method: 'PATCH', path: `/branches/${branchId}/invoice-notes`, body: { invoiceNotes: notes, invoiceRemarks: remarks, invoiceNotes2: notes2, stampTitle: title, stampName: name } }, 'Saved')}>Save</button>

      <div className="space-y-2">
        <p className="text-sm font-medium">Stamp / signature image</p>
        {stamp.data?.dataUrl ? <img src={stamp.data.dataUrl} alt="Stamp" className="h-16 rounded border border-neutral-300 bg-white p-1" /> : <p className="text-neutral-500">{branch?.hasStampImage ? 'Loading…' : 'No image uploaded yet.'}</p>}
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void shrinkScan(file).then((dataUrl) => run('stamp', 'Stamp image', { method: 'PUT', path: `/branches/${branchId}/stamp-image`, body: { dataUrl } }, 'Stamp uploaded'), (err) => setMessage({ ok: false, text: (err as Error).message }))
        }} />
        <div className="flex gap-2">
          <button className={btn} disabled={off} onClick={() => fileRef.current?.click()}>{branch?.hasStampImage ? 'Replace image' : 'Upload image'}</button>
          {branch?.hasStampImage && <button className={btn} disabled={off} onClick={() => void run('stamp', 'Remove stamp image', { method: 'DELETE', path: `/branches/${branchId}/stamp-image` }, 'Stamp removed')}>Remove</button>}
        </div>
        <p className="text-xs text-neutral-500">Scan or photo of the signature; it is shrunk automatically.</p>
      </div>
    </div>
  )
}
