import type { ReactNode } from 'react'

export function LoadingState({ label = 'Loading…' }: { label?: string }) {
  return (
    <div role="status" className="flex flex-col items-center gap-3 p-10 text-neutral-500">
      <span className="h-8 w-8 animate-spin rounded-full border-4 border-neutral-300 border-t-teal-600" />
      <span className="text-sm">{label}</span>
    </div>
  )
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 p-10 text-center">
      <p className="text-base font-medium">{title}</p>
      {hint && <p className="text-sm text-neutral-500">{hint}</p>}
      {action}
    </div>
  )
}

export function ErrorState({ title = 'Something went wrong', detail, onRetry }: {
  title?: string
  detail?: string
  onRetry?: () => void
}) {
  return (
    <div role="alert" className="flex flex-col items-center gap-2 p-10 text-center">
      <p className="text-base font-medium text-red-600 dark:text-red-400">{title}</p>
      {detail && <p className="text-sm text-neutral-500">{detail}</p>}
      {onRetry && (
        <button onClick={onRetry} className="mt-2 rounded-lg bg-teal-700 px-4 py-2 text-sm text-white">
          Try again
        </button>
      )}
    </div>
  )
}
