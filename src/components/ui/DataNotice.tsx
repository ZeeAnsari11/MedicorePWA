import { useOnline } from '@/hooks/useOnline'
import { ageLabel } from '@/offline/query'

/** Says plainly when what is on screen is a saved copy, and how old it is. */
export function DataNotice({ fromCache, cachedAt }: { fromCache: boolean; cachedAt?: number }) {
  const online = useOnline()
  if (!fromCache && online) return null
  return (
    <p role="status" className="text-xs text-neutral-500" data-testid="data-notice">
      {online ? 'Refreshing…' : 'Offline'} · showing saved data{cachedAt ? ` from ${ageLabel(cachedAt)}` : ''}
    </p>
  )
}
