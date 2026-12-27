import { inputCls } from './Modal'
import { Select } from './Select'

export type StatusFilter = 'all' | 'active' | 'inactive'

/** Active / Inactive filter shared by the list screens (customers, products, vendors, manufacturers, users). */
export const matchesStatus = (f: StatusFilter, active: boolean) => f === 'all' || (f === 'active') === active

export function StatusFilterSelect({ value, onChange, allLabel = 'All' }: { value: StatusFilter; onChange: (v: StatusFilter) => void; allLabel?: string }) {
  return (
    <label className="block text-sm">Status
      <Select className={inputCls} value={value} onChange={(e) => onChange(e.target.value as StatusFilter)}>
        <option value="all">{allLabel}</option><option value="active">Active</option><option value="inactive">Inactive</option>
      </Select>
    </label>
  )
}
