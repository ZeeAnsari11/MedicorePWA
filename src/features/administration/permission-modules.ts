import { useApiQuery } from '@/offline/query'
import type { PermissionModule } from './admin-api'

export type PermissionTemplate = { key: string; label: string; permissions: string[] }

/** Module and action definitions: the single source of truth for the permission matrix. */
export function usePermissionModules() {
  const q = useApiQuery<{ modules: PermissionModule[]; templates: PermissionTemplate[] }>('/permissions/modules')
  return { modules: q.data?.modules ?? [], templates: q.data?.templates ?? [], loading: q.loading && !q.data, error: q.error, refresh: q.refresh }
}
