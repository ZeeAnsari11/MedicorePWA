import { useState } from 'react'
import { useAuth } from '@/auth/auth-store'
import { can } from '@/auth/permissions'
import { DataNotice } from '@/components/ui/DataNotice'
import { btn, btnPrimary, cardCls } from '@/components/ui/Modal'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States'
import { useOnline } from '@/hooks/useOnline'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import { useBranchChoice } from '../shared/branch'
import { FormDialog } from '../shared/FormDialog'

type City = { id: string; name: string; isActive: boolean; branchId?: string }
type Territory = { id: string; name: string; cityId: string; isActive: boolean; branchId?: string }
type Dlg = { kind: 'city' | 'territory'; row?: City | Territory }

/** Cities & Territories: cities on top, the selected city's territories below (the web app's two panes). */
export default function LocationsPage() {
  const { record } = useAuth()
  const online = useOnline()
  const bc = useBranchChoice()
  const cities = useApiQuery<City[]>('/locations/cities')
  const territories = useApiQuery<Territory[]>('/locations/territories')
  const [cityId, setCityId] = useState<string | null>(null)
  const [dlg, setDlg] = useState<Dlg | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const canCreate = can(record, 'locations:create')
  const canUpdate = can(record, 'locations:update')
  // Like the web: the first city is open until another is picked, so its territories and Add territory show straight away.
  const city = (cities.data ?? []).find((c) => c.id === cityId) ?? (cities.data ?? [])[0]
  const places = (territories.data ?? []).filter((t) => t.cityId === city?.id)
  const branchName = (id?: string) => record?.branches.find((b) => b.id === id)?.name

  const send = async (label: string, method: 'POST' | 'PATCH', path: string, body: unknown) => {
    await performWrite({ label, type: `locations.${method.toLowerCase()}`, entity: 'locations', replaySafe: false, request: { method, path, body } })
    invalidateApi()
  }
  const toggle = async (kind: 'city' | 'territory', r: City | Territory) => {
    setMessage(null)
    try {
      await send(`${r.isActive ? 'Deactivate' : 'Activate'} ${kind}`, 'PATCH', `/locations/${kind === 'city' ? 'cities' : 'territories'}/${r.id}`, { isActive: !r.isActive })
    } catch (e) {
      setMessage((e as Error).message)
    }
  }

  const row = (kind: 'city' | 'territory', r: City | Territory, active: boolean) => (
    <li key={r.id} className={`${cardCls} ${r.isActive ? '' : 'opacity-60'} ${active ? 'border-teal-600' : ''}`} data-testid={`${kind}-${r.id}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {kind === 'city' ? (
          <button className="min-w-0 flex-1 text-left" onClick={() => setCityId(r.id)}>
            <span className="font-medium">{r.name}</span>
            {branchName(r.branchId) && <span className="ml-2 text-neutral-500">{branchName(r.branchId)}</span>}
          </button>
        ) : (
          <span className="font-medium">{r.name}</span>
        )}
        <span className="text-xs text-neutral-500">{r.isActive ? 'Active' : 'Inactive'}</span>
      </div>
      {canUpdate && (
        <div className="mt-2 flex gap-2">
          <button className={btn} disabled={!online} onClick={() => setDlg({ kind, row: r })}>Rename</button>
          <button className={btn} disabled={!online} onClick={() => void toggle(kind, r)}>{r.isActive ? 'Deactivate' : 'Activate'}</button>
        </div>
      )}
    </li>
  )

  return (
    <section className="space-y-5">
      <div><h1 className="text-xl font-semibold">Cities &amp; Territories</h1><p className="text-sm text-neutral-500">The lists customers are placed in; they appear as dropdowns on the customer form</p></div>
      <DataNotice fromCache={cities.fromCache} cachedAt={cities.cachedAt} />
      {!online && (canCreate || canUpdate) && <p className="text-xs text-neutral-500">Changes here need a connection.</p>}
      {message && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{message}</p>}
      {cities.error && !cities.data ? (
        <ErrorState title="Failed to load locations" detail={cities.error.message} onRetry={() => void cities.refresh()} />
      ) : cities.loading && !cities.data ? (
        <LoadingState />
      ) : (
        <>
          <div>
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-sm font-medium text-neutral-500">Cities</h2>
              {canCreate && <button className={btnPrimary} disabled={!online} onClick={() => setDlg({ kind: 'city' })}>Add city</button>}
            </div>
            {(cities.data ?? []).length === 0 ? <EmptyState title="No cities yet" hint="Add a city, then the territories inside it" /> : <ul className="space-y-2">{(cities.data ?? []).map((c) => row('city', c, c.id === city?.id))}</ul>}
          </div>
          <div>
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-sm font-medium text-neutral-500">Territories{city ? ` of ${city.name}` : ''}</h2>
              {canCreate && city && <button className={btnPrimary} disabled={!online} onClick={() => setDlg({ kind: 'territory' })}>Add territory</button>}
            </div>
            {!city ? <p className="text-sm text-neutral-500">Select a city to see its territories.</p> : places.length === 0 ? <p className="text-sm text-neutral-500">No territories in this city yet.</p> : <ul className="space-y-2">{places.map((t) => row('territory', t, false))}</ul>}
          </div>
        </>
      )}

      {dlg && (
        <FormDialog
          title={`${dlg.row ? 'Rename' : 'Add'} ${dlg.kind === 'city' ? 'City' : 'Territory'}`}
          fields={[
            { name: 'name', label: 'Name', required: 'Name is required' },
            { name: 'branchId', label: 'Branch', type: 'choice', required: 'Branch is required', disabled: !bc.canChoose, hidden: !!dlg.row || dlg.kind === 'territory', options: bc.active.map((b) => ({ value: b.id, label: b.name })) },
          ]}
          initial={{ name: dlg.row?.name ?? '', branchId: bc.defaultBranchId }}
          onClose={() => setDlg(null)}
          onSubmit={async (v) => {
            const name = v.name.trim()
            if (dlg.row) await send(`Rename ${dlg.kind}`, 'PATCH', `/locations/${dlg.kind === 'city' ? 'cities' : 'territories'}/${dlg.row.id}`, { name })
            else if (dlg.kind === 'city') await send('Add city', 'POST', '/locations/cities', { name, branchId: v.branchId })
            else await send('Add territory', 'POST', '/locations/territories', { cityId: city?.id, name })
            setDlg(null)
          }}
        />
      )}
    </section>
  )
}
