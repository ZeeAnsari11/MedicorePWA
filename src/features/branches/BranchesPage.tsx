import { useMemo } from 'react'
import { CatalogPage, diff, type CatalogConfig } from '../shared/CatalogPage'

export type Branch = { id: string; name: string; code: string; address?: string; phone?: string; isMain: boolean; isActive: boolean }

export default function BranchesPage() {
  const cfg = useMemo<CatalogConfig<Branch>>(() => ({
    title: 'Branches', subtitle: "Manage your organization's branches and warehouses", noun: 'branch', newLabel: 'New Branch',
    listPath: '/branches', readKey: 'branches:read', createKey: 'branches:create', updateKey: 'branches:update', removeKey: 'branches:delete',
    report: (rows) => rows.map((b) => ({ Name: b.name, Code: b.code, Address: b.address ?? '', Phone: b.phone ?? '', Main: b.isMain ? 'Yes' : '', Status: b.isActive ? 'Active' : 'Inactive' })),
    searchText: (b) => `${b.name} ${b.code}`,
    card: (b) => (
      <>
        <p className="text-[15px] font-semibold">{b.name} <span className="text-neutral-500">({b.code})</span>{b.isMain && <span className="ml-2 rounded bg-teal-100 px-1.5 py-0.5 text-xs text-teal-800 dark:bg-teal-900/40 dark:text-teal-200">Main</span>}</p>
        <p className="text-neutral-500">{[b.address, b.phone].filter(Boolean).join(' · ')}</p>
      </>
    ),
    fields: () => [
      { name: 'name', label: 'Name', required: 'Name is required', validate: (v) => (v.trim().length < 2 ? 'Too short' : undefined) },
      { name: 'code', label: 'Code', required: 'Code is required', validate: (v) => (v.trim().length < 2 ? 'Too short' : undefined) },
      { name: 'address', label: 'Address', placeholder: 'Optional' },
      { name: 'phone', label: 'Phone', type: 'tel', placeholder: 'Optional' },
      { name: 'isMain', label: 'Main branch', type: 'checkbox' },
    ],
    initial: (b) => ({ name: b?.name ?? '', code: b?.code ?? '', address: b?.address ?? '', phone: b?.phone ?? '', isMain: String(!!b?.isMain) }),
    createBody: (v) => ({ name: v.name.trim(), code: v.code.trim(), address: v.address, phone: v.phone, ...(v.isMain === 'true' ? { isMain: true } : {}) }),
    updateBody: (v, b) => ({ ...diff(v, b, ['name', 'code', 'address', 'phone']), ...((v.isMain === 'true') !== b.isMain ? { isMain: v.isMain === 'true' } : {}) }),
    paths: { create: '/branches', item: (id) => `/branches/${id}`, status: (id) => `/branches/${id}/status`, remove: (id) => `/branches/${id}` },
    locked: (b) => b.isMain, // the main branch cannot be deactivated or deleted
    empty: { none: 'No branches yet', hint: 'Create your first branch to start tracking branch-level inventory' },
  }), [])
  return <CatalogPage cfg={cfg} />
}
