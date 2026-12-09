import { Link } from 'react-router'
import { EmptyState } from '@/components/ui/States'

export default function NotFound() {
  return (
    <EmptyState
      title="Page not found"
      action={<Link to="/" className="mt-2 rounded-lg bg-teal-700 px-4 py-2 text-sm text-white">Go home</Link>}
    />
  )
}
