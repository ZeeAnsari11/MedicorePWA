export type Cell = string | number | null | undefined
export type ReportRow = Record<string, Cell>
export type ReportHeader = { business: string; period: string; branch: string; info: string[]; preparedBy: string; /** The branch's company logo (a data URL), printed top-left. */ logo?: string | null }

export const esc = (v: Cell) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const toNumber = (v: Cell): number => (typeof v === 'number' ? v : Number(String(v ?? '').replace(/,/g, '')) || 0)
import { moneyAmount, wholeAmount } from './money'
export { moneyAmount }

/** The "Total" row for the chosen columns, formatted like the column it adds up. */
export function totalsRow(rows: ReportRow[], columns: string[] | undefined): ReportRow | null {
  if (!columns?.length || rows.length === 0) return null
  const hasDecimals = (h: string) => rows.some((r) => typeof r[h] === 'string' && /\.\d/.test(r[h] as string))
  const anyDecimals = columns.some(hasDecimals)
  const row: ReportRow = {}
  Object.keys(rows[0]).forEach((h, i) => {
    if (columns.includes(h)) {
      const sum = Math.round(rows.reduce((n, r) => n + toNumber(r[h]), 0) * 100) / 100
      const decimals = hasDecimals(h) || (anyDecimals && rows.every((r) => r[h] === '' || r[h] == null))
      const amountText = !hasDecimals(h) && rows.some((r) => typeof r[h] === 'string' && /^-?[\d,]+$/.test(r[h] as string))
      row[h] = amountText ? wholeAmount(sum) : decimals ? sum.toFixed(2) : sum
    } else row[h] = i === 0 ? 'Total' : ''
  })
  return row
}

export function csvText(rows: ReportRow[]): string {
  if (rows.length === 0) return ''
  const heads = Object.keys(rows[0])
  const q = (v: Cell) => `"${String(v ?? '').replace(/"/g, '""')}"`
  return [heads.map(q).join(','), ...rows.map((r) => heads.map((h) => q(r[h])).join(','))].join('\n')
}

const numeric = (v: Cell) => typeof v === 'number' || (typeof v === 'string' && /^-?[\d,]+(\.\d+)?%?$/.test(v.trim()))

/** A print-ready page: the browser's Print dialog offers "Save as PDF". */
export function reportHtml(title: string, header: ReportHeader, summary: Array<[string, Cell]> | undefined, rows: ReportRow[], total: ReportRow | null, now = new Date()): string {
  const heads = Object.keys(rows[0] ?? {})
  const show = (v: Cell) => esc(typeof v === 'number' && Number.isInteger(v) ? v.toLocaleString('en-US') : v)
  const numCols = new Set(heads.filter((h) => {
    if (total && numeric(total[h])) return true
    const filled = rows.map((r) => r[h]).filter((v) => v !== '' && v != null)
    return filled.length > 0 && filled.every(numeric)
  }))
  const cls = (h: string) => (numCols.has(h) ? ' class="n"' : '')
  const date = now.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Karachi' }).replace(/ /g, '-')
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
body{font:12px/1.4 system-ui,sans-serif;margin:12px 24px 24px;color:#111}
.hd{display:grid;grid-template-columns:130px 1fr 130px;align-items:center;margin-bottom:8px}.hd img{max-width:130px;max-height:64px;object-fit:contain;justify-self:start}
.biz{text-align:center;font-size:26px;margin:0}.ttl{text-align:center;font-size:18px;margin:2px 0 0}
.meta{display:flex;justify-content:space-between;gap:24px;font-size:13px;padding-bottom:8px;border-bottom:3px solid #000;margin-bottom:14px}.meta .r{text-align:right}
.pf{position:fixed;left:0;right:0;bottom:0;display:flex;justify-content:space-between;gap:16px;border-top:1px solid #999;padding-top:4px;font-size:10px;color:#555}
.sum{display:flex;flex-wrap:wrap;justify-content:center;gap:8px;margin-bottom:12px}.sum div{border:1px solid #ccc;border-radius:4px;padding:6px 10px}
.sum b{display:block;font-size:14px}.sum span{font-size:10px;text-transform:uppercase;color:#555}
table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #ddd;padding:4px 6px;text-align:left;vertical-align:top}
tfoot td{font-weight:700;border-top:2px solid #999;border-bottom:none}
th{background:#f3f4f6;font-size:11px}td.n,th.n{text-align:right;padding-left:18px}tr{break-inside:avoid}thead{display:table-header-group}
.foot{margin-top:10px;color:#777;font-size:10px}@media print{body{margin:4mm 10mm 18mm}}
</style></head><body>
<div class="hd"><div>${header.logo ? `<img src="${esc(header.logo)}" alt="">` : ''}</div><div><h1 class="biz">${esc(header.business)}</h1><h2 class="ttl">${esc(title)}</h2></div><div></div></div>
<div class="meta"><div>${header.info.map((l) => `<div>${esc(l)}</div>`).join('')}</div><div class="r"><div>${esc(header.period)}</div><div>${esc(header.branch)}</div></div></div>
${summary?.length ? `<div class="sum">${summary.map(([k, v]) => `<div><span>${esc(k)}</span><b>${show(v)}</b></div>`).join('')}</div>` : ''}
<table><thead><tr>${heads.map((h) => `<th${cls(h)}>${esc(h)}</th>`).join('')}</tr></thead>
<tbody>${rows.map((r) => `<tr>${heads.map((h) => `<td${cls(h)}>${show(r[h])}</td>`).join('')}</tr>`).join('')}</tbody>${total ? `<tfoot><tr>${heads.map((h) => `<td${cls(h)}>${show(total[h])}</td>`).join('')}</tr></tfoot>` : ''}</table>
<div class="foot">${rows.length} row${rows.length === 1 ? '' : 's'} · Generated ${now.toLocaleString()}</div>
<div class="pf"><span>${header.preparedBy ? `Prepared By: ${esc(header.preparedBy)}` : ''}</span><span>Print Date: ${esc(date)}</span><span></span></div>
<script>window.onload=function(){window.print()}</script></body></html>`
}
