import { usePermissionModules } from './permission-modules'
import { isMenuOn, keyOf, moduleGroups, ownMenus, setMenus, toggleKey } from './admin-api'

/**
 * One checkbox per menu, in the sidebar's order. A ticked menu is visible and usable, except the actions that have
 * their own checkbox right under it; unticked menus are hidden and blocked. Driven by `GET /permissions/modules`.
 */
export function MenuPicker({ value, onChange, disabled }: { value: string[]; onChange: (keys: string[]) => void; disabled?: boolean }) {
  const { modules } = usePermissionModules()
  const selected = new Set(value)
  const allOn = modules.length > 0 && modules.every((m) => isMenuOn(selected, m))
  return (
    <div className="space-y-3">
      <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" className="size-5" checked={allOn} disabled={disabled} onChange={(e) => onChange(setMenus(value, modules, e.target.checked, true))} />Select all menus</label>
      <div className="rounded-lg border border-neutral-300 dark:border-neutral-700">
        {moduleGroups(modules).map((group) => (
          <div key={group} className="border-b border-neutral-200 px-3 py-3 last:border-b-0 dark:border-neutral-800">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">{group}</p>
            <div className="space-y-2">
              {modules.filter((m) => m.group === group).map((m) => (
                <div key={m.key} className="space-y-2">
                  <label className={`flex items-center gap-2 text-sm ${m.parent ? 'pl-6' : ''}`}><input type="checkbox" className="size-5" checked={isMenuOn(selected, m)} disabled={disabled} onChange={(e) => onChange(setMenus(value, [m], e.target.checked))} />{m.label}</label>
                  {ownMenus(m).map((a) => (
                    <label key={a.key} className={`flex items-center gap-2 pl-6 text-sm ${!isMenuOn(selected, m) ? 'opacity-50' : ''}`}><input type="checkbox" className="size-5" checked={selected.has(keyOf(m, a))} disabled={disabled || !isMenuOn(selected, m)} onChange={(e) => onChange(toggleKey(value, keyOf(m, a), e.target.checked))} />{a.menu}</label>
                  ))}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
