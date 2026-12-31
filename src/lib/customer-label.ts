/** A customer as one string, "Ali Medical Store - Theeng More": the same name can exist in several territories, so lists always carry both. */
export function customerLabel(name: string | undefined | null, territory?: string | null): string {
  const place = territory?.trim()
  const base = name?.trim() ?? ''
  return place && base ? `${base} - ${place}` : base
}
