import { useState, type ReactNode } from 'react'
import { btn, btnPrimary, inputCls, Modal } from '@/components/ui/Modal'
import { DraftNotice } from '@/components/ui/DraftNotice'
import { useDialogDraft } from '@/lib/form-draft'
import { Select } from '@/components/ui/Select'

export type FieldOption = { value: string; label: string }
export type Field = {
  name: string
  label: string
  type?: 'text' | 'tel' | 'number' | 'select' | 'choice' | 'checkbox' | 'url'
  options?: FieldOption[]
  placeholder?: string
  required?: string // the message shown when empty
  disabled?: boolean
  hidden?: boolean
  help?: string
  step?: string
  /** Extra rule; return a message to refuse. Gets all current values. */
  validate?: (value: string, all: Record<string, string>) => string | undefined
}
export type Values = Record<string, string>

/** Field-driven form in a dialog: required/extra validation, inline messages, server error shown above the buttons. */
export function FormDialog({
  title, fields, initial, submitLabel = 'Save', altSubmit, onSubmit, onClose, onChange, children, draft: draftName,
}: {
  title: string
  fields: Field[]
  initial: Values
  submitLabel?: string
  /** A second save button that submits the form with these values added (e.g. "Save as Manufacturer + Vendor"). */
  altSubmit?: { label: string; values: Values }
  onSubmit: (values: Values) => Promise<void>
  onClose: () => void
  /** Lets the caller react to a change (e.g. clear a dependent field). Return the values to store. */
  onChange?: (next: Values, changed: string) => Values
  children?: ReactNode
  /** Keep an unfinished form as a draft under this name (create forms only; never for passwords). */
  draft?: string
}) {
  const [v, setV] = useState<Values>(initial)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [failure, setFailure] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // A form still equal to its starting values is not worth keeping.
  const draft = useDialogDraft<Values>(draftName ?? '', !!draftName, v, setV, (d) => Object.keys(d).every((k) => (d[k] ?? '') === (initial[k] ?? '')))
  const set = (name: string, value: string) =>
    setV((p) => {
      const next = { ...p, [name]: value }
      return onChange ? onChange(next, name) : next
    })

  const submit = async (extra?: Values) => {
    const errs: Record<string, string> = {}
    for (const f of fields.filter((x) => !x.hidden)) {
      const val = v[f.name] ?? ''
      if (f.required && f.type !== 'checkbox' && !val.trim()) errs[f.name] = f.required
      else if (f.validate && !f.disabled) {
        const m = f.validate(val, v)
        if (m) errs[f.name] = m
      }
    }
    setErrors(errs)
    if (Object.keys(errs).length) return
    setBusy(true)
    setFailure(null)
    try {
      await onSubmit(extra ? { ...v, ...extra } : v)
      draft.clear()
    } catch (e) {
      setFailure((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <Modal title={title} onClose={onClose} footer={<><button className={btn} onClick={onClose}>Cancel</button>{altSubmit && <button className={btn} disabled={busy} onClick={() => void submit(altSubmit.values)}>{altSubmit.label}</button>}<button className={btnPrimary} disabled={busy} onClick={() => void submit()}>{busy ? 'Saving…' : submitLabel}</button></>}>
      {draft.resumed && <DraftNotice what={draftName ?? ''} onDiscard={() => { draft.clear(); setV(initial); setErrors({}) }} />}
      {fields.filter((f) => !f.hidden).map((f) => (
        <div key={f.name}>
          {f.type === 'choice' ? (
            <div className="block text-sm">
              {f.label}
              {/* Buttons instead of a native dropdown: a short list (branches) stays inside the dialog on a phone. */}
              <div role="radiogroup" aria-label={f.label} className="mt-1 flex flex-wrap gap-2">
                {f.options?.map((o) => (
                  <button key={o.value} type="button" role="radio" aria-checked={v[f.name] === o.value} disabled={f.disabled}
                    className={`min-h-11 rounded-lg border px-3 text-sm disabled:opacity-60 ${v[f.name] === o.value ? 'border-teal-700 bg-teal-700 text-white' : 'border-neutral-300 dark:border-neutral-700'}`}
                    onClick={() => set(f.name, o.value)}>{o.label}</button>
                ))}
              </div>
            </div>
          ) : (
          <label className={f.type === 'checkbox' ? 'flex items-center gap-2 text-sm' : 'block text-sm'}>
            {f.type === 'checkbox' ? (
              <><input type="checkbox" checked={v[f.name] === 'true'} disabled={f.disabled} onChange={(e) => set(f.name, String(e.target.checked))} /> {f.label}</>
            ) : (
              <>
                {f.label}
                {f.type === 'select' ? (
                  <Select className={inputCls} value={v[f.name] ?? ''} disabled={f.disabled} onChange={(e) => set(f.name, e.target.value)}>
                    <option value="">{f.placeholder ?? `Select ${f.label.toLowerCase()}`}</option>
                    {f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </Select>
                ) : (
                  <input className={inputCls} type={f.type ?? 'text'} step={f.step} inputMode={f.type === 'tel' ? 'tel' : f.type === 'number' ? 'decimal' : undefined} placeholder={f.placeholder} disabled={f.disabled} value={v[f.name] ?? ''} aria-invalid={!!errors[f.name]} onChange={(e) => set(f.name, e.target.value)} />
                )}
              </>
            )}
          </label>
          )}
          {f.help && <span className="block text-xs text-neutral-500">{f.help}</span>}
          {errors[f.name] && <span role="alert" className="text-xs text-red-600 dark:text-red-400">{errors[f.name]}</span>}
        </div>
      ))}
      {children}
      {failure && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{failure}</p>}
    </Modal>
  )
}
