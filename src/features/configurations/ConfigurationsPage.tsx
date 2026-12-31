import { useEffect, useState } from 'react'
import { ApiError } from '@/api/client'
import { useAuth } from '@/auth/auth-store'
import { can, isAdmin } from '@/auth/permissions'
import { DataNotice } from '@/components/ui/DataNotice'
import { btnPrimary, cardCls, inputCls } from '@/components/ui/Modal'
import { useOnline } from '@/hooks/useOnline'
import { invalidateApi } from '@/offline/invalidate'
import { useApiQuery } from '@/offline/query'
import { performWrite } from '@/offline/write'
import { CompanyLogoCard } from './CompanyLogoCard'
import { InvoiceRemarksCard } from './InvoiceRemarksCard'
import { configBranchId, cpSettings, daysValid, expirySettings, percentValid, type ConfigBranch, type InvoiceBalanceConfig } from './config-api'
import { Select } from '@/components/ui/Select'

function Switch({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return <input type="checkbox" role="switch" className="mt-1 size-6 shrink-0" aria-label={label} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
}

export function ConfigurationsPage() {
  const { record } = useAuth()
  const online = useOnline()
  const admin = isAdmin(record)
  const canEdit = can(record, 'configurations:update')
  const [picked, setPicked] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const branches = useApiQuery<ConfigBranch[]>('/branches')
  const list = branches.data ?? []
  const branchId = configBranchId(admin, picked, list, record?.branchId)
  const branch = list.find((b) => b.id === branchId)
  const balance = useApiQuery<InvoiceBalanceConfig>(branchId ? '/customers/invoice-balance-config' : null, { branchId })

  const cp = cpSettings(branch)
  const [percentText, setPercentText] = useState(String(cp.percent))
  useEffect(() => setPercentText(String(cp.percent)), [cp.percent, branchId])
  const ex = expirySettings(branch)
  const [daysText, setDaysText] = useState(String(ex.days))
  useEffect(() => setDaysText(String(ex.days)), [ex.days, branchId])

  const save = async (key: string, label: string, path: string, body: unknown, message: string) => {
    setBusy(key); setError(null); setDone(null)
    try { await performWrite({ label, type: `configurations.${key}`, entity: 'configurations', request: { method: 'PATCH', path, body } }); invalidateApi(); setDone(message) }
    catch (e) { setError(e instanceof ApiError ? e.message : (e as Error).message) } finally { setBusy(null) }
  }
  const off = !canEdit || !branchId || busy !== null
  const b = balance.data

  return (
    <section className="space-y-4 lg:max-w-2xl">
      <div><h1 className="text-xl font-semibold">Configurations</h1><p className="text-sm text-neutral-500">Business-wide settings.</p></div>
      {admin && list.length > 1 && (
        <Select className={`${inputCls} max-w-xs`} aria-label="Branch" value={branchId ?? ''} onChange={(e) => setPicked(e.target.value)}>{list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
      )}
      <DataNotice fromCache={balance.fromCache || branches.fromCache} cachedAt={balance.cachedAt ?? branches.cachedAt} />
      {!online && <p className="text-xs text-neutral-500">You are offline. This is saved on this device and sent when you are back online.</p>}
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {done && <p role="status" className="text-sm text-green-700 dark:text-green-400">{done}</p>}

      <div className={`${cardCls} flex items-start justify-between gap-4`}>
        <div className="space-y-1">
          <p className="text-[15px] font-semibold">Show previous balance on customer invoice</p>
          <p className="text-neutral-500">Turns "Show outstanding balance on invoice" on or off for every customer of the selected branch. Each invoice then shows the customer's Previous Balance and the Accumulative Balance next to its totals.{b && b.total > 0 && b.branchEnabled && !b.allEnabled && <> On for {b.enabled} of {b.total} customers; the others were turned off one by one.</>}</p>
        </div>
        <Switch label="Show previous balance on customer invoice" checked={!!b?.branchEnabled} disabled={off || balance.loading} onChange={(on) => void save('invoice-balance', 'Invoice balance setting', '/customers/invoice-balance-config', { branchId, enabled: on }, on ? 'Turned on for every customer of this branch' : 'Turned off for every customer of this branch')} />
      </div>

      <CompanyLogoCard canEdit={canEdit} />
      <InvoiceRemarksCard branchId={branchId} branch={branch} canEdit={canEdit} />

      <div className={`${cardCls} space-y-3`}>
        <div className="space-y-1">
          <p className="text-[15px] font-semibold">Sale rate</p>
          <p className="text-neutral-500">Highest TP Sale: every unit of a product sells at the highest TP among its batches still in stock. Batch Wise TP Sale: each batch sells at its own TP, with its own CP and DP, one sale line per batch. Applies to the selected branch.</p>
        </div>
        <Select className={`${inputCls} max-w-xs`} aria-label="Sale rate" value={branch?.saleRateMode ?? 'HIGHEST_TP'} disabled={off}
          onChange={(e) => void save('sale-rate', 'Sale rate', `/branches/${branchId}/sale-rate`, { mode: e.target.value }, 'Saved')}>
          <option value="HIGHEST_TP">Highest TP Sale</option>
          <option value="BATCH_WISE">Batch Wise TP Sale</option>
        </Select>
      </div>

      <div className={`${cardCls} space-y-3`}>
        <div className="space-y-1">
          <p className="text-[15px] font-semibold">Vendor payment mode</p>
          <p className="text-neutral-500">Invoice-wise: a vendor payment is applied only to the bills you choose. Lump sum: a payment with no bills chosen is applied to the vendor's open bills, oldest first (e.g. 3,000 settles bills of 500, 1,000 and 1,500); anything over stays as an advance. The vendor ledger shows it as one payment naming each bill it settled. You can switch at any time; payments already made are not changed.</p>
        </div>
        <Select className={`${inputCls} max-w-xs`} aria-label="Vendor payment mode" value={branch?.vendorPaymentMode ?? 'INVOICE_WISE'} disabled={off}
          onChange={(e) => void save('payment-mode', 'Vendor payment mode', `/branches/${branchId}/payment-mode`, { mode: e.target.value }, 'Saved')}>
          <option value="INVOICE_WISE">Invoice-wise</option>
          <option value="LUMP_SUM">Lump sum</option>
        </Select>
      </div>

      <div className={`${cardCls} space-y-3`}>
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="text-[15px] font-semibold">Make paid PO editable</p>
            <p className="text-neutral-500">When on, an admin can edit a purchase order in place even after it is marked paid or partly paid. Payments already recorded stay as they are and the payment status follows the new total (which cannot go below what is already paid). The vendor cannot be changed, and a purchase with returns or a cancelled one stays locked. Other users still cannot edit it. Applies to the selected branch.</p>
          </div>
          <Switch label="Make paid PO editable" checked={branch?.allowPaidPurchaseEdit ?? false} disabled={off} onChange={(on) => void save('paid-edit', 'Make paid PO editable', `/branches/${branchId}/paid-purchase-edit`, { enabled: on }, 'Saved')} />
        </div>
      </div>

      <div className={`${cardCls} space-y-3`}>
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="text-[15px] font-semibold">Calculate CP / TP on %</p>
            <p className="text-neutral-500">Used on purchases to work out the product's CP and TP. Rate (TP) selected: if the line has a Disc %, CP = TP less that Disc %; if it has none, CP = TP less this percentage. Rate (CP) selected: TP is worked out from this percentage, with or without a Disc %. Applies to the selected branch.</p>
          </div>
          <Switch label="Calculate CP / TP on %" checked={cp.enabled} disabled={off} onChange={(on) => void save('cp', 'CP / TP setting', `/branches/${branchId}/cp-config`, { enabled: on, percent: percentValid(percentText) ? Number(percentText) : cp.percent }, 'Saved')} />
        </div>
        {cp.enabled && (
          <div className="flex items-end gap-2">
            <label className="block text-sm font-medium">Percentage<input className={`${inputCls} w-32`} type="number" inputMode="decimal" min={0} max={100} step="0.01" disabled={!canEdit} value={percentText} onChange={(e) => setPercentText(e.target.value)} /></label>
            <button className={btnPrimary} disabled={off || !percentValid(percentText) || Number(percentText) === cp.percent} onClick={() => void save('cp', 'CP / TP setting', `/branches/${branchId}/cp-config`, { enabled: true, percent: Number(percentText) }, 'Saved')}>Save</button>
          </div>
        )}
      </div>

      <div className={`${cardCls} space-y-3`}>
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="text-[15px] font-semibold">Expiring in X days</p>
            <p className="text-neutral-500">Adds an "Expiring in X days" choice to the stock filter on Inventory, with its count and the warning on batches close to expiry. Applies to the selected branch.</p>
          </div>
          <Switch label="Expiring in X days" checked={ex.enabled} disabled={off} onChange={(on) => void save('expiry', 'Expiry alert setting', `/branches/${branchId}/expiry-config`, { enabled: on, days: daysValid(daysText) ? Number(daysText) : ex.days }, 'Saved')} />
        </div>
        {ex.enabled && (
          <div className="flex items-end gap-2">
            <label className="block text-sm font-medium">Days<input className={`${inputCls} w-32`} type="number" inputMode="numeric" min={1} max={365} step="1" disabled={!canEdit} value={daysText} onChange={(e) => setDaysText(e.target.value)} /></label>
            <button className={btnPrimary} disabled={off || !daysValid(daysText) || Number(daysText) === ex.days} onClick={() => void save('expiry', 'Expiry alert setting', `/branches/${branchId}/expiry-config`, { enabled: true, days: Number(daysText) }, 'Saved')}>Save</button>
          </div>
        )}
      </div>
    </section>
  )
}
