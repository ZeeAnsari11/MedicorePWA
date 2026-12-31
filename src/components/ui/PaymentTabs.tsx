/** Value for unpaid and partial together (the API's paymentStatus=OUTSTANDING). */
export const OUTSTANDING = 'OUTSTANDING'

/** All / Outstanding (unpaid + partial) / Paid tabs with counts, above a list. `value` is '' for All. */
export function PaymentTabs({ value, onChange, counts }: { value: string; onChange: (v: string) => void; counts: Record<string, number | undefined> }) {
  const tabs: Array<[string, string]> = [['', 'All'], [OUTSTANDING, 'Outstanding'], ['PAID', 'Paid']]
  return (
    <div role="tablist" aria-label="Payment status" className="flex flex-wrap items-center gap-1">
      {tabs.map(([key, label]) => (
        <button
          key={key || 'all'}
          type="button"
          role="tab"
          aria-selected={value === key}
          onClick={() => onChange(key)}
          className={`rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${value === key ? 'bg-blue-50 text-blue-800 dark:bg-blue-500/15 dark:text-blue-200' : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100'}`}
        >
          {label} {counts[key] ?? 0}
        </button>
      ))}
    </div>
  )
}
