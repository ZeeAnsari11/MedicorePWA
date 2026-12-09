import type { OutboxOp } from '@/db'

/** Optional per-op-type list of payload paths that hold entity ids (`items[].productId`). Others are matched by value. */
const ID_REFS = new Map<string, string[]>()
export const registerIdRefs = (type: string, paths: string[]) => void ID_REFS.set(type, paths)

type Rewrite<T> = { value: T; changed: boolean }

function rewriteAt(node: unknown, parts: string[], from: string, to: string): Rewrite<unknown> {
  if (parts.length === 0) return node === from ? { value: to, changed: true } : { value: node, changed: false }
  const [head, ...rest] = parts
  if (head === '[]') {
    if (!Array.isArray(node)) return { value: node, changed: false }
    let changed = false
    const value = node.map((n) => {
      const r = rewriteAt(n, rest, from, to)
      changed ||= r.changed
      return r.value
    })
    return { value: changed ? value : node, changed }
  }
  if (node && typeof node === 'object' && !Array.isArray(node) && head in node) {
    const r = rewriteAt((node as Record<string, unknown>)[head], rest, from, to)
    return r.changed ? { value: { ...(node as object), [head]: r.value }, changed: true } : { value: node, changed: false }
  }
  return { value: node, changed: false }
}

/** Replaces every string exactly equal to `from`. Ids are uuidv7/ObjectId, so accidental equality is not a concern. */
function rewriteDeep(node: unknown, from: string, to: string): Rewrite<unknown> {
  if (node === from) return { value: to, changed: true }
  if (Array.isArray(node)) {
    let changed = false
    const value = node.map((n) => {
      const r = rewriteDeep(n, from, to)
      changed ||= r.changed
      return r.value
    })
    return { value: changed ? value : node, changed }
  }
  if (node && typeof node === 'object') {
    let changed = false
    const value: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(node)) {
      const r = rewriteDeep(v, from, to)
      changed ||= r.changed
      value[k] = r.value
    }
    return { value: changed ? value : node, changed }
  }
  return { value: node, changed: false }
}

export function rewriteIds(node: unknown, from: string, to: string, paths?: string[]): Rewrite<unknown> {
  if (!paths) return rewriteDeep(node, from, to)
  let value = node
  let changed = false
  for (const p of paths) {
    const r = rewriteAt(value, p.replace(/\[\]/g, '.[]').split('.').filter(Boolean), from, to)
    value = r.value
    changed ||= r.changed
  }
  return { value, changed }
}

/**
 * The patch that points an unsent op at a server-assigned id, or null when it references nothing. Op ids
 * (`dependsOn`) never change, only entity ids do. Pure and idempotent: a second run finds nothing to rewrite.
 */
export function aliasPatch(op: OutboxOp, from: string, to: string): Partial<OutboxOp> | null {
  const paths = ID_REFS.get(op.type)
  const patch: Partial<OutboxOp> = {}
  for (const key of ['payload', 'preconditions', 'expect'] as const) {
    if (op[key] === undefined) continue
    const r = rewriteIds(op[key], from, to, paths)
    if (r.changed) patch[key] = r.value
  }
  if (op.clientId === from) patch.clientId = to
  return Object.keys(patch).length ? patch : null
}
