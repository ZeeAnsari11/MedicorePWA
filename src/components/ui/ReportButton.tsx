import { useState } from 'react'
import { useAuth } from '@/auth/auth-store'
import { btn } from '@/components/ui/Modal'
import { useCompanyLogo } from '@/features/shared/company-logo'
import { csvText, reportHtml, slug, totalsRow, type Cell, type ReportRow } from '@/lib/report-export'

type Props = {
  title: string
  rows: ReportRow[]
  subtitle?: string
  info?: string[]
  summary?: Array<[string, Cell]> | ((rows: ReportRow[]) => Array<[string, Cell]> | undefined)
  totalColumns?: string[]
  disabled?: boolean
  /** Rows fetched at click time (e.g. a paged list). */
  getRows?: () => Promise<ReportRow[]>
}

/** "Download Report": the rows as an Excel/CSV file or a printable PDF. Works offline from the rows on screen. */
export function ReportButton({ title, rows, subtitle, info, summary, totalColumns, disabled, getRows }: Props) {
  const { record } = useAuth()
  const logo = useCompanyLogo()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const load = async () => (getRows ? getRows() : rows)

  const run = async (kind: 'csv' | 'pdf') => {
    setOpen(false); setError(null)
    try {
      const data = await load()
      if (!data.length) return
      const total = totalsRow(data, totalColumns)
      if (kind === 'csv') {
        const url = URL.createObjectURL(new Blob([csvText([...data, ...(total ? [total] : [])])], { type: 'text/csv;charset=utf-8;' }))
        const a = document.createElement('a'); a.href = url; a.download = `${slug(title)}.csv`
        document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url)
        return
      }
      const branch = record?.selectedBranch && record.selectedBranch !== 'all' ? (record.branches.find((b) => b.id === record.selectedBranch)?.name ?? '') : 'All branches'
      const html = reportHtml(title, { business: '', logo, period: subtitle ?? `As of ${new Date().toLocaleDateString('en-GB')}`, branch, info: info ?? [], preparedBy: record?.username ?? '' }, typeof summary === 'function' ? summary(data) : summary, data, total)
      const win = window.open('', '_blank')
      if (!win) { setError('Allow pop-ups to print the report.'); return }
      win.document.write(html); win.document.close()
    } catch (e) { setError((e as Error).message) }
  }

  return (
    <div className="relative">
      <button className={btn} disabled={disabled || (!getRows && rows.length === 0)} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>Download Report</button>
      {open && (
        <ul role="menu" className="absolute right-0 z-20 mt-1 w-40 rounded-lg border border-neutral-300 bg-white text-sm shadow dark:border-neutral-700 dark:bg-neutral-900">
          <li><button role="menuitem" className="w-full px-3 py-2 text-left" onClick={() => void run('csv')}>Excel / CSV</button></li>
          <li><button role="menuitem" className="w-full px-3 py-2 text-left" onClick={() => void run('pdf')}>Print / PDF</button></li>
        </ul>
      )}
      {error && <p role="alert" className="absolute right-0 mt-1 w-48 text-xs text-red-600">{error}</p>}
    </div>
  )
}
