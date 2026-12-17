import { useApiQuery } from '@/offline/query'

/** The company logo (one for the whole company) as a data URL; null while loading or when none is uploaded (the Medicore logo shows then). */
export function useCompanyLogo(): string | null {
  const q = useApiQuery<{ dataUrl: string | null }>('/company-logo')
  return q.data?.dataUrl ?? null
}
