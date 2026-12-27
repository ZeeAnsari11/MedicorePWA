import { matchesStatus, StatusFilterSelect, type StatusFilter } from '@/components/ui/StatusFilter'
import { FilterPanel, FilterToggle } from '@/components/ui/FilterPanel'
import { useState } from 'react'
import { ApiError } from '@/api/client'
import { useAuth } from '@/auth/auth-store'
import { can, isAdmin } from '@/auth/permissions'
import { DataNotice } from '@/components/ui/DataNotice'
import { btn, btnPrimary, cardCls, inputCls, Modal } from '@/components/ui/Modal'
import { ReportButton } from '@/components/ui/ReportButton'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States'
import { useOnline } from '@/hooks/useOnline'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import { useBranchChoice } from '../shared/branch'
import { matches, TENANT_ROLE_LABEL, userCreateBody, userProblems, userUpdateBody, type AdminUser, type Role, type TenantRole, type UserValues } from './admin-api'
import { Select } from '@/components/ui/Select'

const errText = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error).message)

export function UsersPage() {
  const { record } = useAuth()
  const online = useOnline()
  const canEdit = can(record, 'users:update')
  const q = useApiQuery<AdminUser[]>('/users')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [editing, setEditing] = useState<AdminUser | 'new' | null>(null)
  const [password, setPassword] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const users = (q.data ?? []).filter((u) => matchesStatus(statusFilter, u.status === 'ACTIVE') && matches(search, u.fullName, u.username, u.phone, u.role?.name, u.city, u.territory))

  const toggle = async (u: AdminUser) => {
    setError(null)
    try { await performWrite({ label: `${u.status === 'ACTIVE' ? 'Disable' : 'Enable'} user ${u.username}`, type: 'users.status', entity: 'users', request: { method: 'PATCH', path: `/users/${u.id}/status`, body: { status: u.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE' } } }); invalidateApi() } catch (e) { setError(errText(e)) }
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h1 className="text-xl font-semibold">Users</h1><p className="text-sm text-neutral-500">Manage users and assign roles</p></div>
        <FilterToggle />
      </div>
      <div className="flex gap-2">
        <div className="flex flex-1 flex-wrap gap-2 [&>*]:flex-1">
          <ReportButton title="Users" rows={users.map((u) => ({ Name: u.fullName, Username: u.username, Phone: u.phone ?? '', Role: u.role?.name ?? u.tenantRole, Territory: u.territory ?? '', City: u.city, Status: u.status }))} />
          {can(record, 'users:create') && <button className={btnPrimary} onClick={() => setEditing('new')}>New User</button>}
        </div>
      </div>
      <DataNotice fromCache={q.fromCache} cachedAt={q.cachedAt} />
      {!online && <p className="text-xs text-neutral-500">You are offline. This is saved on this device and sent when you are back online.</p>}
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {q.error && !q.data ? <ErrorState title="Failed to load users" detail={q.error.message} onRetry={() => void q.refresh()} />
        : q.loading && !q.data ? <LoadingState />
        : (q.data ?? []).length === 0 ? <EmptyState title="No users yet" hint="Create your first user to get started" />
        : (
          <>
            <FilterPanel activeCount={(search ? 1 : 0) + (statusFilter !== 'all' ? 1 : 0)}>
              <input className={inputCls} type="search" aria-label="Search users" placeholder="Search users..." value={search} onChange={(e) => setSearch(e.target.value)} />
              <StatusFilterSelect value={statusFilter} onChange={setStatusFilter} allLabel="All users" />
            </FilterPanel>
            <ul className="space-y-2">
              {users.map((u) => (
                <li key={u.id} className={cardCls}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0"><p className="text-[15px] font-semibold">{u.fullName}</p><p className="text-neutral-500">{u.username}{u.phone ? ` · ${u.phone}` : ''}</p><p className="text-xs text-neutral-500">{TENANT_ROLE_LABEL[u.tenantRole]} · {u.role?.name ?? '—'} · {u.city || '—'} · {u.status}</p></div>
                    <label className="flex shrink-0 items-center gap-2 text-xs"><input type="checkbox" role="switch" className="size-5" aria-label={`Active ${u.username}`} checked={u.status === 'ACTIVE'} disabled={!can(record, 'users:deactivate')} onChange={() => void toggle(u)} />Active</label>
                  </div>
                  <button className={`${btn} mt-2`} disabled={!canEdit} onClick={() => setEditing(u)}>Edit</button>
                </li>
              ))}
              {users.length === 0 && <EmptyState title="No users match" />}
            </ul>
          </>
        )}
      {editing && <UserDialog user={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onCreated={(p) => { setEditing(null); setPassword(p) }} />}
      {password !== null && <TempPassword password={password} onClose={() => setPassword(null)} />}
    </section>
  )
}

function UserDialog({ user, onClose, onCreated }: { user?: AdminUser; onClose: () => void; onCreated: (password: string) => void }) {
  const { record } = useAuth()
  const online = useOnline()
  const bc = useBranchChoice()
  const roles = useApiQuery<Role[]>('/roles')
  const main = (record?.branches ?? []).find((b) => b.isMain && b.isActive) ?? bc.active[0]
  const [v, setV] = useState<UserValues>({
    username: user?.username ?? '', fullName: user?.fullName ?? '', phone: user?.phone ?? '', city: user?.city ?? '', address: user?.address ?? '', password: '',
    tenantRole: user?.tenantRole ?? 'TENANT_USER', roleId: user?.roleId ?? null, branchId: user?.branchId ?? bc.lockedBranchId ?? main?.id ?? '',
  })
  const set = <K extends keyof UserValues>(k: K, val: UserValues[K]) => setV((p) => ({ ...p, [k]: val }))
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mode = user ? 'edit' : 'create'
  const problems = userProblems(v, mode)
  const isAdminRole = v.tenantRole === 'TENANT_SUPER_ADMIN'
  const err = (k: keyof UserValues) => (touched && problems[k] ? <span className="text-xs text-red-600">{problems[k]}</span> : null)

  const save = async () => {
    setTouched(true)
    if (Object.keys(problems).length) return
    setBusy(true); setError(null)
    try {
      if (user) {
        await performWrite({ label: `Edit user ${user.username}`, type: 'users.update', entity: 'users', request: { method: 'PATCH', path: `/users/${user.id}`, body: userUpdateBody(user, v) } })
        invalidateApi(); onClose()
      } else {
        const r = await performWrite<{ temporaryPassword?: string }>({ label: `Add user ${v.username}`, type: 'users.create', entity: 'users', replaySafe: false, request: { method: 'POST', path: '/users', body: userCreateBody(v) } })
        invalidateApi()
        if (r.status === 'done' && r.data.temporaryPassword) onCreated(r.data.temporaryPassword); else onClose()
      }
    } catch (e) { setError(errText(e)) } finally { setBusy(false) }
  }
  return (
    <Modal title={user ? 'Edit User' : 'Create User'} onClose={() => !busy && onClose()} footer={<><button className={btn} disabled={busy} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy} onClick={() => void save()}>{busy ? 'Saving...' : 'Save'}</button></>}>
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!online && <p className="text-xs text-neutral-500">You are offline. This is saved on this device and sent when you are back online.</p>}
      <label className="block text-sm">Branch *
        <Select className={inputCls} aria-label="Branch" value={v.branchId} disabled={mode === 'create' && !!bc.lockedBranchId} onChange={(e) => set('branchId', e.target.value)}>
          <option value="">{bc.active.length ? 'Select a branch...' : 'No branches yet: create one first'}</option>{bc.active.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </Select>{err('branchId')}
      </label>
      <label className="block text-sm">Username *<input className={inputCls} autoComplete="off" placeholder="e.g. ali.hamza" disabled={mode === 'edit'} value={v.username} onChange={(e) => set('username', e.target.value)} />{err('username')}</label>
      {mode === 'create' && <label className="block text-sm">Password<input className={inputCls} autoComplete="off" placeholder="Leave blank to generate one" value={v.password} onChange={(e) => set('password', e.target.value)} />{err('password')}<span className="text-xs text-neutral-500">Shown once after saving, to pass on to the user.</span></label>}
      <label className="block text-sm">Full Name *<input className={inputCls} placeholder="John Doe" value={v.fullName} onChange={(e) => set('fullName', e.target.value)} />{err('fullName')}</label>
      <label className="block text-sm">Phone<input className={inputCls} placeholder="Optional" inputMode="tel" value={v.phone} onChange={(e) => set('phone', e.target.value)} /></label>
      <label className="block text-sm">City *<input className={inputCls} placeholder="City" value={v.city} onChange={(e) => set('city', e.target.value)} />{err('city')}</label>
      <label className="block text-sm">Address *<input className={inputCls} placeholder="Street, area" value={v.address} onChange={(e) => set('address', e.target.value)} />{err('address')}</label>
      <label className="block text-sm">Tenant Role *<Select className={inputCls} value={v.tenantRole} onChange={(e) => { const t = e.target.value as TenantRole; setV((p) => ({ ...p, tenantRole: t, roleId: t === 'TENANT_SUPER_ADMIN' ? null : p.roleId })) }}><option value="TENANT_SUPER_ADMIN">Admin</option><option value="TENANT_USER">User</option></Select></label>
      <label className={`block text-sm ${isAdminRole ? 'opacity-50' : ''}`}>User Role {isAdminRole ? '(Not applicable for Admin)' : '(controls which menus this user can see)'}
        <Select className={inputCls} disabled={isAdminRole} value={v.roleId ?? ''} onChange={(e) => set('roleId', e.target.value || null)}>
          <option value="">{isAdminRole ? 'Admin has access to all menus' : 'None'}</option>{(roles.data ?? []).filter((r) => r.isActive).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </Select>
      </label>
      {user && isAdmin(record) && <ResetPassword userId={user.id} username={user.username} online={online} />}
    </Modal>
  )
}

/** Admin only: gives the user a new password (typed, or generated when left blank) and shows it once, to copy. */
function ResetPassword({ userId, username, online }: { userId: string; username: string; online: boolean }) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const tooShort = value.trim() !== '' && value.trim().length < 6
  const reset = async () => {
    setBusy(true); setError(null); setResult(null)
    try {
      const r = await performWrite<{ temporaryPassword: string }>({ label: `Reset password of ${username}`, type: 'users.reset-password', entity: 'users', replaySafe: false, request: { method: 'POST', path: `/users/${userId}/reset-password`, body: { password: value.trim() || undefined } } })
      if (r.status === 'done') { setResult(r.data.temporaryPassword); setValue('') }
    } catch (e) { setError(errText(e)) } finally { setBusy(false) }
  }
  const copy = () => { if (result) void navigator.clipboard?.writeText(result).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) }).catch(() => undefined) }
  return (
    <div className="space-y-2 rounded-lg border border-neutral-300 p-3 dark:border-neutral-700">
      <p className="text-sm font-medium">Reset password</p>
      <p className="text-xs text-neutral-500">Sets a new password for this user; leave it blank to generate one. Passwords are stored securely, so the current one cannot be shown.</p>
      <div className="flex gap-2">
        <input className={inputCls} aria-label="New password" autoComplete="off" placeholder="New password (optional)" value={value} onChange={(e) => setValue(e.target.value)} />
        <button className={btn} disabled={busy || !online || tooShort} onClick={() => void reset()}>{busy ? 'Resetting...' : 'Reset'}</button>
      </div>
      {tooShort && <p className="text-xs text-red-600">Password must be at least 6 characters</p>}
      {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      {result && (
        <div className="space-y-1">
          <p className="text-xs text-neutral-500">New password (shown once; share it with the user):</p>
          <div className="flex gap-2"><input className={`${inputCls} font-mono`} readOnly aria-label="New password result" value={result} onFocus={(e) => e.target.select()} /><button className={btn} onClick={copy}>{copied ? 'Copied' : 'Copy'}</button></div>
        </div>
      )}
    </div>
  )
}

/** Shown once, right after a user is created. */
function TempPassword({ password, onClose }: { password: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  const copy = () => { void navigator.clipboard?.writeText(password).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) }).catch(() => undefined) }
  return (
    <Modal title="User Created Successfully" onClose={onClose} footer={<button className={btnPrimary} onClick={onClose}>Done</button>}>
      <p className="text-sm text-neutral-500">Share this temporary password with the user. It can only be displayed once.</p>
      <div className="flex gap-2"><input className={`${inputCls} font-mono`} readOnly aria-label="Temporary password" value={password} onFocus={(e) => e.target.select()} /><button className={btn} onClick={copy}>{copied ? 'Copied' : 'Copy'}</button></div>
    </Modal>
  )
}
