import type { ReactNode } from 'react'
import { EmptyState } from '@/components/ui/States'
import { useAuth } from './auth-store'
import { canAny } from './permissions'

/** Any one of `keys` grants access (same OR rule as the API's @RequirePermission). */
export default function RequirePermission({ keys, children }: { keys: string[]; children: ReactNode }) {
  const { record } = useAuth()
  if (!canAny(record, keys)) {
    return <EmptyState title="No access" hint="Your account does not have permission to open this screen." />
  }
  return <>{children}</>
}
