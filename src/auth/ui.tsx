import type { ReactNode } from 'react'

export function Screen({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-neutral-50 p-4 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
      <div className="w-full max-w-sm space-y-5 rounded-2xl bg-white p-6 shadow-sm dark:bg-neutral-900">
        <div>
          <p className="text-sm font-semibold text-teal-700 dark:text-teal-400">Medicore</p>
          <h1 className="text-xl font-semibold">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-neutral-500">{subtitle}</p>}
        </div>
        {children}
      </div>
    </div>
  )
}

export const inputCls =
  'min-h-11 w-full rounded-lg border border-neutral-300 bg-white px-3 text-base dark:border-neutral-700 dark:bg-neutral-950'
export const primaryBtn =
  'min-h-11 w-full rounded-lg bg-teal-700 px-4 text-base font-medium text-white disabled:opacity-60'
export const ghostBtn = 'min-h-11 w-full rounded-lg px-4 text-sm text-neutral-600 dark:text-neutral-300'

export function FieldError({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/30 dark:text-red-300">
      {children}
    </p>
  )
}
