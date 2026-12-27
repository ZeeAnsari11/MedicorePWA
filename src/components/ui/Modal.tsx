import type { ReactNode } from 'react'

/** Bottom sheet on phones, centred dialog from `sm` up. Mirrors the web app's dialogs (sticky footer on small screens). */
export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose?: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-30 flex items-end justify-center bg-black/40 sm:items-center" onClick={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={`flex max-h-[92dvh] w-full flex-col rounded-t-2xl bg-white dark:bg-neutral-900 sm:rounded-2xl ${wide ? 'sm:max-w-2xl' : 'sm:max-w-md'}`}>
        <h2 className="border-b border-neutral-200 px-4 py-3 text-lg font-semibold dark:border-neutral-800">{title}</h2>
        <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-neutral-200 px-4 py-3 dark:border-neutral-800" style={{ paddingBottom: 'calc(0.75rem + var(--safe-bottom))' }}>{footer}</div>}
      </div>
    </div>
  )
}

export const btn = 'whitespace-nowrap rounded-[10px] border border-neutral-300 bg-white px-3 py-2 text-sm font-semibold text-neutral-700 shadow-sm dark:border-neutral-600 dark:bg-neutral-900 dark:text-neutral-200'
export const btnPrimary = 'whitespace-nowrap rounded-[10px] bg-teal-700 px-3 py-2 text-sm font-semibold text-white shadow-sm disabled:opacity-50'
export const btnDanger = 'rounded-[10px] bg-red-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50'
export const inputCls = 'w-full rounded-[10px] border border-neutral-300 bg-white px-3 py-2.5 text-sm dark:border-neutral-700 dark:bg-neutral-950'
export const cardCls = 'rounded-[14px] border border-neutral-200 bg-white p-3.5 text-sm shadow-sm dark:border-neutral-800 dark:bg-neutral-900'
