export type AssetSource = 'CASH' | 'BANK' | 'EXISTING'
export type FixedAsset = {
  id: string; assetNumber?: number | string; name: string; cost: number; bookValue: number; purchaseDate: string; source: AssetSource; notes?: string; status: 'ACTIVE' | 'DISPOSED'
  disposal?: { date: string; proceeds: number; gainLoss: number }
}
export const SOURCE_LABEL: Record<AssetSource, string> = { CASH: 'Paid from Cash', BANK: 'Paid from Bank', EXISTING: 'Already owned' }

/** Assets still owned, and what they cost: the figures on the Fixed Assets page and the Balance Sheet (at cost). */
export function assetTotals(list: FixedAsset[]) {
  const active = list.filter((a) => a.status === 'ACTIVE')
  return { count: active.length, cost: active.reduce((n, a) => n + a.cost, 0) }
}

/** Gain (or loss) if the asset is sold for `proceeds`: sale price less cost. Zero proceeds is a write-off. */
export const disposalGainLoss = (cost: number, proceeds: number) => proceeds - cost

export const matchesAsset = (a: FixedAsset, search: string) => {
  const t = search.trim().toLowerCase()
  return !t || [String(a.assetNumber ?? ''), a.name, a.status].some((v) => v.toLowerCase().includes(t))
}
