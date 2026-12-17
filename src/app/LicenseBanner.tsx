import { useApiQuery } from '@/offline/query'

type LicenseStatus = { branchId: string; branchName: string; state: 'ACTIVE' | 'GRACE' | 'EXPIRED' | 'SUSPENDED'; validUntil: string; daysLeft: number; blockedAt: string }

const WARN_DAYS = 7
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })

/** The license notice (same rules and wording as the web app): ending soon, in the grace period, or blocked. */
export function LicenseBanner() {
  const q = useApiQuery<LicenseStatus[]>('/license/status')
  const all = q.data ?? []
  const notices = all.flatMap((s) => {
    const where = all.length > 1 ? `${s.branchName}: ` : ''
    if (s.state === 'SUSPENDED') return [{ bad: true, text: `${where}this branch is suspended. Contact support to restore access.` }]
    if (s.state === 'EXPIRED') return [{ bad: true, text: `${where}the license expired on ${day(s.validUntil)} and the branch is blocked. Renew to continue.` }]
    if (s.state === 'GRACE') return [{ bad: false, text: `${where}the license expired on ${day(s.validUntil)}. Renew before ${day(s.blockedAt)} or the branch will be blocked.` }]
    if (s.daysLeft <= WARN_DAYS) return [{ bad: false, text: `${where}the license ends on ${day(s.validUntil)} (${Math.max(s.daysLeft, 0)} day${s.daysLeft === 1 ? '' : 's'} left). Please renew.` }]
    return []
  })
  if (notices.length === 0) return null
  return (
    <div className="space-y-1">
      {notices.map((n) => (
        <p key={n.text} role="alert" className={`rounded-lg px-3 py-2 text-sm font-medium ${n.bad ? 'bg-red-600 text-white' : 'bg-amber-500 text-black'}`}>{n.text}</p>
      ))}
    </div>
  )
}
