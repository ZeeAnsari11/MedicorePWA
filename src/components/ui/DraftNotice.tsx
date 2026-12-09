import { btn } from '@/components/ui/Modal'

/** Shown on a form that opened with an unfinished draft put back; lets the user throw it away. */
export function DraftNotice({ what, onDiscard }: { what: string; onDiscard: () => void }) {
  return (
    <div role="status" className="flex items-center justify-between gap-3 rounded-lg border border-neutral-300 bg-neutral-50 p-3 text-sm dark:border-neutral-700 dark:bg-neutral-900">
      <span>Resumed your unfinished {what}.</span>
      <button type="button" className={btn} onClick={onDiscard}>Discard draft</button>
    </div>
  )
}
