import { FilterPanel, FilterToggle } from '@/components/ui/FilterPanel'
import { useState } from 'react'
import { ApiError } from '@/api/client'
import { useAuth } from '@/auth/auth-store'
import { can } from '@/auth/permissions'
import { DataNotice } from '@/components/ui/DataNotice'
import { btn, btnDanger, btnPrimary, cardCls, inputCls, Modal } from '@/components/ui/Modal'
import { ReportButton } from '@/components/ui/ReportButton'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States'
import { useOnline } from '@/hooks/useOnline'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import { matches, roleNameProblem, roleUpdate, type Role } from './admin-api'
import { MenuPicker } from './MenuPicker'

const errText = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error).message)

export function RolesPage() {
  const { record } = useAuth()
  const online = useOnline()
  const canEdit = can(record, 'roles:update')
  const q = useApiQuery<Role[]>('/roles')
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<Role | 'new' | null>(null)
  const [deleting, setDeleting] = useState<Role | null>(null)
  const [error, setError] = useState<string | null>(null)
  const roles = (q.data ?? []).filter((r) => matches(search, r.name, r.description))

  const toggle = async (r: Role) => {
    setError(null)
    try { await performWrite({ label: `${r.isActive ? 'Deactivate' : 'Activate'} role ${r.name}`, type: 'roles.status', entity: 'roles', request: { method: 'PATCH', path: `/roles/${r.id}/status`, body: { isActive: !r.isActive } } }); invalidateApi() } catch (e) { setError(errText(e)) }
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h1 className="text-xl font-semibold">Roles</h1><p className="text-sm text-neutral-500">Create and manage roles with permissions</p></div>
        <FilterToggle />
      </div>
      <div className="flex gap-2">
        <div className="flex flex-1 flex-wrap gap-2 [&>*]:flex-1">
          <ReportButton title="Roles" rows={roles.map((r) => ({ Name: r.name, Description: r.description ?? '', Modules: r.allowedModules.length, Status: r.isActive ? 'Active' : 'Inactive' }))} />
          {can(record, 'roles:create') && <button className={btnPrimary} onClick={() => setEditing('new')}>New Role</button>}
        </div>
      </div>
      <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />
      {!online && <p className="text-xs text-neutral-500">You are offline. This is saved on this device and sent when you are back online.</p>}
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {q.error && !q.data ? <ErrorState title="Failed to load roles" detail={q.error.message} onRetry={() => void q.refresh()} />
        : q.loading && !q.data ? <LoadingState />
        : (q.data ?? []).length === 0 ? <EmptyState title="No roles yet" hint="Create your first role to assign permissions to users" />
        : (
          <>
            <FilterPanel activeCount={search ? 1 : 0}>
              <input className={inputCls} type="search" aria-label="Search roles" placeholder="Search roles..." value={search} onChange={(e) => setSearch(e.target.value)} />
            </FilterPanel>
            <ul className="space-y-2">
              {roles.map((r) => (
                <li key={r.id} className={cardCls}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0"><p className="text-[15px] font-semibold">{r.name}</p>{r.description && <p className="text-neutral-500">{r.description}</p>}<p className="text-xs text-neutral-500">{r.allowedModules.length} modules · {r.isActive ? 'Active' : 'Inactive'}</p></div>
                    <label className="flex shrink-0 items-center gap-2 text-xs"><input type="checkbox" role="switch" className="size-5" aria-label={`Active ${r.name}`} checked={r.isActive} disabled={!canEdit} onChange={() => void toggle(r)} />Active</label>
                  </div>
                  <div className="mt-2 flex gap-2">
                    <button className={btn} disabled={!canEdit} onClick={() => setEditing(r)}>Edit</button>
                    <button className={btn} disabled={!can(record, 'roles:delete')} onClick={() => setDeleting(r)}>Delete</button>
                  </div>
                </li>
              ))}
              {roles.length === 0 && <EmptyState title="No roles match" />}
            </ul>
          </>
        )}
      {editing && <RoleDialog role={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {deleting && <DeleteRole role={deleting} onClose={() => setDeleting(null)} />}
    </section>
  )
}

function RoleDialog({ role, onClose }: { role?: Role; onClose: () => void }) {
  const [name, setName] = useState(role?.name ?? '')
  const [description, setDescription] = useState(role?.description ?? '')
  const [modules, setModules] = useState<string[]>(role?.allowedModules ?? [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [touched, setTouched] = useState(false)
  const problem = roleNameProblem(name)

  const save = async () => {
    setTouched(true)
    if (problem) return
    setBusy(true); setError(null)
    try {
      await performWrite(role
        ? { label: `Edit role ${role.name}`, type: 'roles.update', entity: 'roles', request: { method: 'PATCH', path: `/roles/${role.id}`, body: roleUpdate(role, { name, description, allowedModules: modules }) } }
        : { label: `Add role ${name.trim()}`, type: 'roles.create', entity: 'roles', request: { method: 'POST', path: '/roles', body: { name, description, allowedModules: modules } } })
      invalidateApi(); onClose()
    } catch (e) { setError(errText(e)) } finally { setBusy(false) }
  }
  return (
    <Modal title={role ? 'Edit Role' : 'Create Role'} wide onClose={() => !busy && onClose()} footer={<><button className={btn} disabled={busy} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy} onClick={() => void save()}>{busy ? 'Saving...' : 'Save'}</button></>}>
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      <label className="block text-sm">Name<input className={inputCls} placeholder="e.g., Inventory Manager" aria-invalid={touched && !!problem} value={name} onChange={(e) => setName(e.target.value)} />{touched && problem && <span className="text-xs text-red-600">{problem}</span>}</label>
      <label className="block text-sm">Description<input className={inputCls} placeholder="Optional description" value={description} onChange={(e) => setDescription(e.target.value)} /></label>
      <div className="space-y-2 text-sm"><p>Menus</p><MenuPicker value={modules} onChange={setModules} /></div>
    </Modal>
  )
}

function DeleteRole({ role, onClose }: { role: Role; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const go = async () => {
    setBusy(true); setError(null)
    try { await performWrite({ label: `Delete role ${role.name}`, type: 'roles.delete', entity: 'roles', request: { method: 'DELETE', path: `/roles/${role.id}` } }); invalidateApi(); onClose() }
    catch (e) { setError(e instanceof ApiError && e.status === 409 ? 'Role is assigned to users. Deactivate it instead.' : errText(e)) } finally { setBusy(false) }
  }
  return (
    <Modal title={`Delete ${role.name}?`} onClose={() => !busy && onClose()} footer={<><button className={btn} disabled={busy} onClick={onClose}>Cancel</button><button className={btnDanger} disabled={busy} onClick={() => void go()}>{busy ? 'Deleting...' : 'Delete'}</button></>}>
      <p className="text-sm text-neutral-500">Are you sure you want to delete this role?</p>
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
    </Modal>
  )
}
