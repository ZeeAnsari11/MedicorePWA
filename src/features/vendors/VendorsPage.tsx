import { useMemo } from 'react'
import { wholeAmount } from '@/lib/money'
import { Link } from 'react-router'
import { useAuth } from '@/auth/auth-store'
import { can } from '@/auth/permissions'
import { btn } from '@/components/ui/Modal'
import { CatalogPage, diff, type CatalogConfig } from '../shared/CatalogPage'
import { useBranchChoice } from '../shared/branch'

export type Vendor = { id: string; company: string; branchId?: string; distributorType?: string; contactName?: string; contactPhone?: string; address?: string; isActive: boolean; totalPurchased?: number; totalPaid?: number; outstandingBalance?: number; rateTypes?: ('TP' | 'CP' | 'BOTH')[] }

export default function VendorsPage() {
  const { record } = useAuth()
  const bc = useBranchChoice()
  const cfg = useMemo<CatalogConfig<Vendor>>(() => ({
    title: 'Vendors', draft: true, subtitle: 'Distributors and suppliers you buy products from', noun: 'vendor', newLabel: 'New Vendor',
    listPath: '/vendors', readKey: 'vendors:read', createKey: 'vendors:create', updateKey: 'vendors:update',
    searchText: (v) => v.company,
    searchFields: (v) => [v.company, v.distributorType, v.contactName, v.contactPhone, v.address].filter(Boolean).join(' '),
    asOfLabel: 'Payable as of', selectable: true, reportTotalColumns: ['Payable'],
    summary: (rows) => [
      ['Vendors', String(rows.length)],
      ['Total purchased', wholeAmount(rows.reduce((n, v) => n + (v.totalPurchased ?? 0), 0))],
      ['Paid', wholeAmount(rows.reduce((n, v) => n + (v.totalPaid ?? 0), 0))],
      ['Payable', wholeAmount(rows.reduce((n, v) => n + Math.max(v.outstandingBalance ?? 0, 0), 0))],
    ],
    // Vendors we buy from at these rates (any of the ticked ones).
    extraFilter: {
      label: 'Rate type', allLabel: 'All rate types',
      options: [{ value: 'TP', label: 'Bought at Rate (TP)' }, { value: 'CP', label: 'Bought at Rate (CP)' }, { value: 'BOTH', label: 'Bought at CP/TP' }],
      matches: (v, ticked) => ticked.some((t) => (v.rateTypes as string[] | undefined)?.includes(t)),
    },
    matchesBranch: (v, b) => !v.branchId || v.branchId === b,
    report: (rows) => rows.map((v) => ({ Company: v.company, Branch: bc.active.find((b) => b.id === v.branchId)?.name ?? '', Type: v.distributorType ?? '', Contact: [v.contactName, v.contactPhone].filter(Boolean).join(' · '), Address: v.address ?? '', Payable: wholeAmount(v.outstandingBalance ?? 0), Status: v.isActive ? 'Active' : 'Inactive' })),
    card: (v) => (
      <>
        <p className="text-[15px] font-semibold">{v.company}{v.distributorType && <span className="ml-1 text-neutral-500">· {v.distributorType}</span>}</p>
        <p className="text-neutral-500">{[v.contactName, v.contactPhone].filter(Boolean).join(' · ')}</p>
        {v.address && <p className="text-neutral-500">{v.address}</p>}
        <p className="text-neutral-500">{v.branchId ? (record?.branches.find((b) => b.id === v.branchId)?.name ?? '') : ''}</p>
        <p className="text-neutral-500">Payable {wholeAmount(v.outstandingBalance ?? 0)}</p>
      </>
    ),
    fields: (mode) => [
      { name: 'company', label: 'Company', placeholder: 'e.g., City Pharma Distributors', required: 'Company is required', validate: (v) => (v.trim().length < 2 ? 'Too short' : undefined) },
      { name: 'branchId', label: 'Branch', type: 'select', required: mode === 'create' ? 'Branch is required' : undefined, disabled: !bc.canChoose || mode === 'edit', options: bc.active.map((b) => ({ value: b.id, label: b.name })) },
      { name: 'distributorType', label: 'Type', placeholder: 'e.g., Distributor, Wholesaler' },
      { name: 'contactName', label: 'Contact name', placeholder: 'Optional' },
      { name: 'contactPhone', label: 'Contact phone', type: 'tel', placeholder: 'Optional' },
      { name: 'address', label: 'Address', placeholder: 'Optional' },
    ],
    initial: (v, def) => ({ company: v?.company ?? '', branchId: v?.branchId ?? def, distributorType: v?.distributorType ?? '', contactName: v?.contactName ?? '', contactPhone: v?.contactPhone ?? '', address: v?.address ?? '' }),
    createBody: (v) => ({ company: v.company.trim(), branchId: v.branchId, distributorType: v.distributorType, contactName: v.contactName, contactPhone: v.contactPhone, address: v.address }),
    updateBody: (v, r) => diff(v, r, ['company', 'distributorType', 'contactName', 'contactPhone', 'address']),
    paths: { create: '/vendors', item: (id) => `/vendors/${id}`, status: (id) => `/vendors/${id}/status` },
    defaultBranchId: bc.defaultBranchId,
    extraActions: (v) => (can(record, 'acc_vendor_ledger:read') ? <Link className={btn} to={`/accounting/vendor-ledger?party=${v.id}`}>View ledger</Link> : null),
    empty: { none: 'No vendors yet', hint: 'Add a vendor to start recording purchases' },
  }), [record, bc.canChoose, bc.active, bc.defaultBranchId])
  return <CatalogPage cfg={cfg} />
}
