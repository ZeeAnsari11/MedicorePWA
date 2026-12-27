import { useState } from 'react'
import { ApiError } from '@/api/client'
import { btn, btnPrimary, inputCls, Modal } from '@/components/ui/Modal'
import { invalidateApi } from '@/offline/invalidate'
import { performWrite } from '@/offline/write'
import { Select } from '@/components/ui/Select'

type CityChoice = { id: string; name: string; branchId?: string }

/**
 * Creates a city (in `branchId`), or a territory under a city chosen in the dialog: the web's quick-create dialogs.
 * Needs a connection. The new name is handed back so it can be ticked at once.
 */
export function LocationQuickCreate({ kind, branchId, cityChoices, defaultCityId, onCreated, onClose }: {
  kind: 'city' | 'territory'; branchId: string | null; cityChoices?: CityChoice[]; defaultCityId?: string
  onCreated: (name: string) => void; onClose: () => void
}) {
  const [name, setName] = useState('')
  const [cityId, setCityId] = useState(defaultCityId ?? '')
  const [attempted, setAttempted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const label = kind === 'city' ? 'City' : 'Territory'
  const city = (cityChoices ?? []).find((c) => c.id === cityId)

  const submit = async () => {
    setAttempted(true)
    if (!name.trim() || (kind === 'territory' && !city)) return
    setBusy(true); setError(null)
    try {
      const r = await performWrite<{ name: string }>({
        label: `Add ${kind} ${name.trim()}`, type: `locations.${kind}`, entity: 'locations',
        request: kind === 'city'
          ? { method: 'POST', path: '/locations/cities', body: { name: name.trim(), branchId } }
          : { method: 'POST', path: '/locations/territories', body: { cityId: city!.id, branchId: city!.branchId ?? branchId ?? undefined, name: name.trim() } },
      })
      invalidateApi()
      onCreated(r.status === 'done' ? r.data.name : name.trim())
      onClose()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : (e as Error).message)
    } finally { setBusy(false) }
  }

  return (
    <Modal title={`Create ${label}`} onClose={() => !busy && onClose()} footer={<><button className={btn} disabled={busy} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy} onClick={() => void submit()}>{busy ? 'Saving...' : 'Create'}</button></>}>
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {kind === 'territory' && (
        <label className="block text-sm">City *
          <Select className={inputCls} aria-label="City" value={cityId} onChange={(e) => setCityId(e.target.value)}>
            <option value="">Select city</option>
            {(cityChoices ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          {attempted && !city && <span className="text-xs text-red-600">City is required</span>}
        </label>
      )}
      <label className="block text-sm">{label} *
        <input className={inputCls} autoFocus aria-label={label} placeholder={kind === 'city' ? 'e.g., Kasur' : 'e.g., Kangan Pur'} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void submit() } }} />
        {attempted && !name.trim() && <span className="text-xs text-red-600">{label} is required</span>}
      </label>
    </Modal>
  )
}
