import { useMemo } from 'react'
import { useAuth } from '@/auth/auth-store'
import { can } from '@/auth/permissions'
import { CatalogPage, diff, type CatalogConfig } from '../shared/CatalogPage'
import { useBranchChoice } from '../shared/branch'

export type Manufacturer = { id: string; name: string; branchId?: string; country?: string; contactPhone?: string; website?: string; isActive: boolean }

export default function ManufacturersPage() {
  const { record } = useAuth()
  const bc = useBranchChoice()
  const cfg = useMemo<CatalogConfig<Manufacturer>>(() => ({
    title: 'Manufacturers', draft: true, subtitle: 'Companies that make the products you distribute', noun: 'manufacturer', newLabel: 'New Manufacturer',
    listPath: '/manufacturers', readKey: 'manufacturers:read', createKey: 'manufacturers:create', updateKey: 'manufacturers:update',
    searchText: (m) => m.name,
    matchesBranch: (m, b) => m.branchId === b, // a branch shows only its own; branch-less (legacy) ones appear under "All branches"
    report: (rows) => rows.map((m) => ({ Name: m.name, Country: m.country ?? '', Phone: m.contactPhone ?? '', Website: m.website ?? '', Status: m.isActive ? 'Active' : 'Inactive' })),
    card: (m) => (
      <>
        <p className="text-[15px] font-semibold">{m.name}</p>
        <p className="text-neutral-500">{[m.country, m.contactPhone].filter(Boolean).join(' · ')}</p>
        {m.website && <p className="text-neutral-500">{m.website}</p>}
        <p className="text-neutral-500">{m.branchId ? (record?.branches.find((b) => b.id === m.branchId)?.name ?? '') : 'All branches'}</p>
      </>
    ),
    fields: (mode) => [
      { name: 'name', label: 'Name', placeholder: 'e.g., GSK', required: 'Name is required', validate: (v) => (v.trim().length < 2 ? 'Too short' : undefined) },
      { name: 'branchId', label: 'Branch', type: 'select', required: mode === 'create' ? 'Branch is required' : undefined, disabled: !bc.canChoose, options: bc.active.map((b) => ({ value: b.id, label: b.name })) },
      { name: 'country', label: 'Country', placeholder: 'Optional' },
      { name: 'contactPhone', label: 'Contact phone', type: 'tel', placeholder: 'Optional' },
      { name: 'website', label: 'Website', placeholder: 'Optional' },
      { name: 'alsoCreateVendor', label: 'Also create as vendor', type: 'checkbox', hidden: mode !== 'create' || !can(record, 'vendors:create') },
    ],
    initial: (m, def) => ({ name: m?.name ?? '', branchId: m?.branchId ?? def, country: m?.country ?? '', contactPhone: m?.contactPhone ?? '', website: m?.website ?? '', alsoCreateVendor: 'false' }),
    createBody: (v) => ({ name: v.name.trim(), branchId: v.branchId, country: v.country, contactPhone: v.contactPhone, website: v.website, ...(v.alsoCreateVendor === 'true' ? { alsoCreateVendor: true } : {}) }),
    updateBody: (v, m) => ({ ...diff(v, m, ['name', 'country', 'contactPhone', 'website']), ...(v.branchId && v.branchId !== m.branchId ? { branchId: v.branchId } : {}) }),
    paths: { create: '/manufacturers', item: (id) => `/manufacturers/${id}`, status: (id) => `/manufacturers/${id}/status` },
    defaultBranchId: bc.defaultBranchId,
    empty: { none: 'No manufacturers yet', hint: 'Add the companies that make your products before adding products' },
  }), [record, bc.canChoose, bc.active, bc.defaultBranchId])
  return <CatalogPage cfg={cfg} />
}
