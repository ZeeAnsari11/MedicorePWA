/**
 * A product's packing as "10's": every plain number gets 's, and several numbers (separated by commas or spaces) are
 * spaced out: "10,15" -> "10's 15's", "10's" stays "10's". Anything else ("100ml", "10x10") is left as typed.
 */
export function formatPacking(value: string | null | undefined): string {
  if (!value) return ''
  return value
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((part) => (/^\d+(?:['’]?s)?$/i.test(part) ? `${part.replace(/['’]?s$/i, '')}'s` : part))
    .join(' ')
}

/** What the packing box shows while typing: the 's is always there and the caret stays before it (12| -> 12|'s). */
export function typedPacking(raw: string): { text: string; caret: number } {
  const typed = raw.replace(/['’]s/gi, '')
  const trailingSeparator = /[\s,]$/.test(typed)
  const tokens = typed.split(/[\s,]+/).filter(Boolean)
  const text = tokens.map((t) => (/^\d+$/.test(t) ? `${t}'s` : t)).join(' ') + (trailingSeparator && tokens.length ? ' ' : '')
  const caret = !trailingSeparator && /^\d+$/.test(tokens[tokens.length - 1] ?? '') ? text.length - 2 : text.length
  return { text, caret }
}
