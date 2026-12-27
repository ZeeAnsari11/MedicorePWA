import { wholeAmount } from '@/lib/money'
import { useId } from 'react'

const COLORS = ['#4f46e5', '#12b76a', '#f79009', '#dc2626', '#7c3aed', '#0891b2', '#db2777', '#65a30d']
const W = 320, H = 160, PAD = { l: 8, r: 8, t: 8, b: 22 }
const money = wholeAmount
const nice = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(0)}k` : String(Math.round(n)))

/** Dependency-free charts: small inline SVG that scale to the screen and work offline. */
const dayLabel = (d: string) => { const t = new Date(`${d.slice(0, 10)}T00:00:00`); return Number.isNaN(t.getTime()) ? d : `${t.getDate()} ${t.toLocaleString('en', { month: 'short' })}` }

/** Daily revenue as a line over a soft gradient, with value gridlines and date ticks. */
export function AreaTrend({ data, label }: { data: { date: string; revenue: number }[]; label: string }) {
  const id = useId()
  const TW = 340, TH = 190, L = 34, R = 10, T = 10, B = 24
  const top = Math.max(1, ...data.map((d) => d.revenue))
  const step = (() => { const raw = top / 4, p = 10 ** Math.floor(Math.log10(raw)); const f = raw / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p })()
  const max = Math.ceil(top / step) * step
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step)
  const x = (i: number) => L + (data.length === 1 ? (TW - L - R) / 2 : (i * (TW - L - R)) / (data.length - 1))
  const y = (v: number) => T + (1 - v / max) * (TH - T - B)
  const line = data.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d.revenue).toFixed(1)}`).join(' ')
  const area = `${line} L${x(data.length - 1).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z`
  const every = Math.max(1, Math.ceil(data.length / 6))
  return (
    <figure>
      <svg viewBox={`0 0 ${TW} ${TH}`} role="img" aria-label={label} className="w-full">
        <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#4f46e5" stopOpacity="0.18" /><stop offset="1" stopColor="#4f46e5" stopOpacity="0" /></linearGradient></defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={TW - R} y1={y(t)} y2={y(t)} stroke="currentColor" strokeOpacity="0.1" />
            <text x={L - 6} y={y(t) + 3} fontSize="9" textAnchor="end" fill="currentColor" opacity="0.55">{t === 0 ? '0' : nice(t)}</text>
          </g>
        ))}
        <path d={area} fill={`url(#${id})`} />
        <path d={line} fill="none" stroke="#4f46e5" strokeWidth="1.8" strokeLinejoin="round" />
        {data.length <= 31 && data.map((d, i) => <circle key={d.date} cx={x(i)} cy={y(d.revenue)} r="2.6" fill="#fff" stroke="#4f46e5" strokeWidth="1.4"><title>{`${d.date}: ${money(d.revenue)}`}</title></circle>)}
        {data.map((d, i) => (i % every === 0 || i === data.length - 1) && <text key={d.date} x={x(i)} y={TH - 8} fontSize="9" textAnchor={i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle'} fill="currentColor" opacity="0.55">{dayLabel(d.date)}</text>)}
      </svg>
    </figure>
  )
}

export function Bars({ data, series, label }: { data: Record<string, number | string>[]; series: { key: string; name: string; color: string }[]; label: string }) {
  const max = Math.max(1, ...data.flatMap((d) => series.map((s) => Math.abs(Number(d[s.key]) || 0))))
  const group = (W - PAD.l - PAD.r) / Math.max(1, data.length)
  const bw = Math.max(1, Math.min(14, (group - 2) / series.length))
  const base = H - PAD.b
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="w-full">
        <line x1={PAD.l} x2={W - PAD.r} y1={base} y2={base} stroke="currentColor" strokeOpacity="0.2" />
        {data.map((d, i) => series.map((s, k) => {
          const v = Math.abs(Number(d[s.key]) || 0)
          const h = (v / max) * (base - PAD.t)
          return <rect key={`${i}-${s.key}`} x={PAD.l + i * group + (group - bw * series.length) / 2 + k * bw} y={base - h} width={bw} height={h} fill={s.color}><title>{`${d.date}: ${s.name} ${Number(d[s.key]) || 0}`}</title></rect>
        }))}
        <text x={PAD.l} y={H - 6} fontSize="9" fill="currentColor" opacity="0.6">{String(data[0]?.date ?? '')}</text>
        <text x={W - PAD.r} y={H - 6} fontSize="9" textAnchor="end" fill="currentColor" opacity="0.6">{String(data[data.length - 1]?.date ?? '')}</text>
      </svg>
      <figcaption className="flex flex-wrap gap-3 text-xs text-neutral-500">{series.map((s) => <span key={s.key} className="inline-flex items-center gap-1"><i className="size-2 rounded-sm" style={{ background: s.color }} />{s.name}</span>)}</figcaption>
    </figure>
  )
}

/** A donut with its legend: each slice shows its share of the total. */
export function Donut({ data, label, format = money }: { data: { name: string; value: number }[]; label: string; format?: (n: number) => string }) {
  const total = data.reduce((s, d) => s + Math.max(0, d.value), 0)
  const r = 50, c = 2 * Math.PI * r
  let offset = 0
  return (
    <figure className="flex flex-wrap items-center gap-4">
      <svg viewBox="0 0 120 120" role="img" aria-label={label} className="size-32 shrink-0 -rotate-90">
        {total === 0 ? <circle cx="60" cy="60" r={r} fill="none" stroke="currentColor" strokeOpacity="0.15" strokeWidth="20" />
          : data.map((d, i) => {
            const len = (Math.max(0, d.value) / total) * c
            const el = <circle key={d.name} cx="60" cy="60" r={r} fill="none" stroke={COLORS[i % COLORS.length]} strokeWidth="20" strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-offset}><title>{`${d.name}: ${format(d.value)}`}</title></circle>
            offset += len
            return el
          })}
      </svg>
      <figcaption className="min-w-0 flex-1 space-y-1 text-xs">
        {data.map((d, i) => <p key={d.name} className="flex flex-wrap items-center justify-between gap-2"><span className="inline-flex min-w-0 items-center gap-1.5"><i className="size-2 shrink-0 rounded-sm" style={{ background: COLORS[i % COLORS.length] }} /><span className="truncate">{d.name}</span></span><span className="tabular-nums text-neutral-500">{format(d.value)}{total > 0 ? ` · ${((d.value / total) * 100).toFixed(0)}%` : ''}</span></p>)}
      </figcaption>
    </figure>
  )
}
