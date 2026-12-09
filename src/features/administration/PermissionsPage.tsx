import { useState } from 'react'
import { ApiError } from '@/api/client'
import { useAuth } from '@/auth/auth-store'
import { can } from '@/auth/permissions'
import { DataNotice } from '@/components/ui/DataNotice'
import { btn, btnPrimary, cardCls, inputCls, Modal } from '@/components/ui/Modal'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States'
import { useOnline } from '@/hooks/useOnline'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import { matches, permissionProblems, permissionUpdateBody, type CatalogPermission, type PermissionValues } from './admin-api'

export function PermissionsPage() {
  const { record } = useAuth()
  const q = useApiQuery<CatalogPermission[]>('/permissions')
  const [search, setSearch] = useState('')
  const [dialog, setDialog] = useState<{ mode: 'create' | 'edit' | 'view'; permission?: CatalogPermission } | null>(null)
  const list = (q.data ?? []).filter((p) => matches(search, p.key, p.name, p.module, p.isSystem ? 'System' : 'Custom'))
  return (
    <section className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div><h1 className="text-xl font-semibold">Permissions</h1><p className="text-sm text-neutral-500">Manage permissions and assign them to roles</p></div>
        {can(record, 'permissions:create') && <button className={btnPrimary} onClick={() => setDialog({ mode: 'create' })}>New Permission</button>}
      </div>
      <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />
      {q.error && !q.data ? <ErrorState title="Failed to load permissions" detail={q.error.message} onRetry={() => void q.refresh()} />
        : q.loading && !q.data ? <LoadingState />
        : (q.data ?? []).length === 0 ? <EmptyState title="No permissions yet" hint="Permissions will appear here once they are created" />
        : (
          <>
            <input className={inputCls} type="search" aria-label="Search permissions" placeholder="Search permissions..." value={search} onChange={(e) => setSearch(e.target.value)} />
            <ul className="space-y-2">
              {list.map((p) => (
                <li key={p.id} className={cardCls}>
                  <button className="block w-full text-left" onClick={() => setDialog({ mode: 'view', permission: p })}>
                    <code className="rounded bg-neutral-100 px-2 py-0.5 text-xs dark:bg-neutral-800">{p.key}</code>
                    <p className="mt-1 font-medium">{p.name}</p>
                    <p className="text-xs text-neutral-500">{p.module} · {p.isSystem ? 'System' : 'Custom'} · {p.isActive ? 'Active' : 'Inactive'}</p>
                  </button>
                  {!p.isSystem && <button className={`${btn} mt-2`} disabled={!can(record, 'permissions:update')} onClick={() => setDialog({ mode: 'edit', permission: p })}>Edit</button>}
                </li>
              ))}
              {list.length === 0 && <EmptyState title="No permissions match" />}
            </ul>
          </>
        )}
      {dialog && <PermissionDialog mode={dialog.mode} permission={dialog.permission} onClose={() => setDialog(null)} />}
    </section>
  )
}

function PermissionDialog({ mode, permission, onClose }: { mode: 'create' | 'edit' | 'view'; permission?: CatalogPermission; onClose: () => void }) {
  const online = useOnline()
  const [v, setV] = useState<PermissionValues>({ key: permission?.key ?? '', name: permission?.name ?? '', description: permission?.description ?? '', module: permission?.module ?? '' })
  const set = (k: keyof PermissionValues, val: string) => setV((p) => ({ ...p, [k]: val }))
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const readOnly = mode === 'view'
  const problems = permissionProblems(v, mode === 'create' ? 'create' : 'edit')
  const err = (k: keyof PermissionValues) => (touched && problems[k] ? <span className="text-xs text-red-600">{problems[k]}</span> : null)

  const save = async () => {
    setTouched(true)
    if (Object.keys(problems).length) return
    setBusy(true); setError(null)
    try {
      await performWrite(mode === 'edit' && permission
        ? { label: `Edit permission ${permission.key}`, type: 'permissions.update', entity: 'permissions', replaySafe: false, request: { method: 'PATCH', path: `/permissions/${permission.id}`, body: permissionUpdateBody(v) } }
        : { label: `Add permission ${v.key}`, type: 'permissions.create', entity: 'permissions', replaySafe: false, request: { method: 'POST', path: '/permissions', body: { key: v.key, name: v.name, description: v.description || undefined, module: v.module } } })
      invalidateApi(); onClose()
    } catch (e) { setError(e instanceof ApiError ? e.message : (e as Error).message) } finally { setBusy(false) }
  }
  return (
    <Modal title={mode === 'create' ? 'Create Permission' : mode === 'edit' ? 'Edit Permission' : 'View Permission'} onClose={() => !busy && onClose()} footer={<><button className={btn} disabled={busy} onClick={onClose}>Close</button>{!readOnly && <button className={btnPrimary} disabled={busy || !online} onClick={() => void save()}>{busy ? 'Saving...' : 'Save'}</button>}</>}>
      {readOnly && <p className="text-sm text-neutral-500">System permissions cannot be edited</p>}
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!online && !readOnly && <p className="text-xs text-neutral-500">Saving a permission needs a connection.</p>}
      <label className="block text-sm">Key<input className={inputCls} placeholder="e.g., users:read" disabled={readOnly || mode === 'edit'} value={v.key} onChange={(e) => set('key', e.target.value)} />{err('key')}</label>
      <label className="block text-sm">Name<input className={inputCls} placeholder="e.g., View users" disabled={readOnly} value={v.name} onChange={(e) => set('name', e.target.value)} />{err('name')}</label>
      <label className="block text-sm">Description<input className={inputCls} placeholder="Optional description" disabled={readOnly} value={v.description} onChange={(e) => set('description', e.target.value)} /></label>
      <label className="block text-sm">Module<input className={inputCls} placeholder="e.g., Users" disabled={readOnly} value={v.module} onChange={(e) => set('module', e.target.value)} />{err('module')}</label>
    </Modal>
  )
}
