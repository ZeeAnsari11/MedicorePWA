import { useRef, useState } from 'react'
import { ApiError } from '@/api/client'
import { btn, cardCls } from '@/components/ui/Modal'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'

/** Shrinks the picked logo to a small JPEG on white (the API accepts about 90 KB), so any phone photo or file can be used. */
async function shrinkLogo(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 480 / bitmap.width, 240 / bitmap.height)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.85)
}

type Props = { canEdit: boolean; online: boolean }

/** The company logo: one for the whole company (every branch). Shown instead of the Medicore logo in the app and printed on every PDF and invoice. */
export function CompanyLogoCard({ canEdit, online }: Props) {
  const fileRef = useRef<HTMLInputElement>(null)
  const logo = useApiQuery<{ dataUrl: string | null }>('/company-logo')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const off = !canEdit || !online || busy
  const has = !!logo.data?.dataUrl

  const run = async (label: string, request: { method: 'PUT' | 'DELETE'; path: string; body?: unknown }, ok: string) => {
    setBusy(true); setMessage(null)
    try { await performWrite({ label, type: 'configurations.logo', entity: 'configurations', replaySafe: false, request }); invalidateApi(); setMessage({ ok: true, text: ok }) }
    catch (e) { setMessage({ ok: false, text: e instanceof ApiError ? e.message : (e as Error).message }) } finally { setBusy(false) }
  }

  return (
    <div className={`${cardCls} space-y-3`}>
      <div className="space-y-1">
        <p className="font-medium">Company logo</p>
        <p className="text-neutral-500">One logo for the whole company, for every branch. Shown instead of the Medicore logo in the app menu, and printed at the top of every report PDF and invoice. Without one, the Medicore logo is used.</p>
      </div>
      <div className="flex h-20 items-center justify-center rounded-lg border border-neutral-300 bg-white p-2 dark:border-neutral-700">
        {logo.data?.dataUrl
          ? <img src={logo.data.dataUrl} alt="Company logo" className="max-h-full max-w-full object-contain" />
          : logo.loading ? <p className="text-neutral-500">Loading…</p>
          : <span className="flex items-center gap-2 text-neutral-500"><img src="/icon.svg" alt="" className="size-8" />Medicore logo (default)</span>}
      </div>
      <input ref={fileRef} type="file" accept="image/png,image/jpeg" className="hidden" aria-label="Logo file" onChange={(e) => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (file) void shrinkLogo(file).then((dataUrl) => run('Company logo', { method: 'PUT', path: '/company-logo', body: { dataUrl } }, 'Logo saved'), (err) => setMessage({ ok: false, text: (err as Error).message }))
      }} />
      <div className="flex gap-2">
        <button className={btn} disabled={off} onClick={() => fileRef.current?.click()}>{has ? 'Replace logo' : 'Upload logo'}</button>
        {has && <button className={btn} disabled={off} onClick={() => void run('Remove company logo', { method: 'DELETE', path: '/company-logo' }, 'Logo removed; the Medicore logo shows again')}>Remove</button>}
      </div>
      {message && <p role={message.ok ? 'status' : 'alert'} className={`text-sm ${message.ok ? 'text-green-700 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>{message.text}</p>}
    </div>
  )
}
