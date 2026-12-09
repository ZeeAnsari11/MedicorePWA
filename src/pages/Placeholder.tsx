import { EmptyState } from '@/components/ui/States'

/** Module screens arrive in later phases; this keeps navigation, states and tests honest meanwhile. */
export function ModulePlaceholder({ title }: { title: string }) {
  return (
    <section>
      <h1 className="mb-2 text-xl font-semibold">{title}</h1>
      <EmptyState title={`${title} is not built yet`} hint="Planned for a later phase." />
    </section>
  )
}
