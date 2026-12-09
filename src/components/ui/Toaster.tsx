import { dismiss, useToasts } from '@/stores/toast'

export function Toaster() {
  const toasts = useToasts()
  if (toasts.length === 0) return null
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-center gap-2 px-4">
      {toasts.map((t) => (
        <button key={t.id} onClick={() => dismiss(t.id)} className={`pointer-events-auto max-w-md rounded-lg px-4 py-2 text-left text-sm text-white shadow-lg ${t.kind === 'success' ? 'bg-neutral-900 dark:bg-neutral-100 dark:text-neutral-900' : 'bg-red-700'}`}>{t.text}</button>
      ))}
    </div>
  )
}
