import type { OpMeta } from '@/db'

export type Plan = {
  /** Ready to send now, in send order. */
  runnable: OpMeta[]
  toBlock: { opId: string; reason: string }[]
  toUnblock: string[]
}

const WAITING = new Set(['pending', 'inflight', 'failed_retryable', 'blocked'])
const order = (a: OpMeta, b: OpMeta) => a.createdAt - b.createdAt || (a.opId < b.opId ? -1 : 1)

/**
 * Decides what may be sent. An op waits for everything in `dependsOn` plus every earlier op on the same
 * entity id (so edits to one record never overtake each other). An op is poisoned, and blocked, when something
 * it waits for is rejected, missing (discarded), or part of a cycle. `blocked` is derived: it clears by itself
 * once the cause is edited, retried or re-created. Ops on a record in `held` (a pull conflict) wait untouched.
 */
export function planOps(ops: OpMeta[], now: number, held: ReadonlySet<string> = new Set()): Plan {
  const byId = new Map(ops.map((o) => [o.opId, o]))
  const sorted = [...ops].sort(order)
  const deps = new Map<string, string[]>()
  const seen = new Map<string, string[]>() // entity|clientId → earlier ops
  for (const o of sorted) {
    const key = `${o.entity}|${o.clientId}`
    const earlier = seen.get(key) ?? []
    deps.set(o.opId, [...new Set([...o.dependsOn, ...earlier])])
    seen.set(key, [...earlier, o.opId])
  }

  const reason = new Map<string, string>() // poison roots
  const state = new Map<string, 'visiting' | 'done'>()
  const visit = (id: string, path: string[]) => {
    state.set(id, 'visiting')
    for (const d of deps.get(id) ?? []) {
      if (!byId.has(d)) reason.set(id, 'dependency_missing')
      else if (state.get(d) === 'visiting') for (const c of d === id ? [id] : [...path.slice(path.indexOf(d)), id]) reason.set(c, 'dependency_cycle')
      else if (!state.has(d)) visit(d, [...path, id])
    }
    state.set(id, 'done')
  }
  for (const o of sorted) if (!state.has(o.opId)) visit(o.opId, [])

  const poisonedBy = (id: string, stack: Set<string>): string | null => {
    if (stack.has(id)) return 'dependency_cycle'
    if (reason.has(id)) return reason.get(id)!
    stack.add(id)
    for (const d of deps.get(id) ?? []) {
      const dep = byId.get(d)
      if (!dep) return 'dependency_missing'
      if (dep.status === 'rejected') return 'dependency_rejected'
      if (poisonedBy(d, stack)) return 'dependency_blocked'
    }
    stack.delete(id)
    return null
  }

  const plan: Plan = { runnable: [], toBlock: [], toUnblock: [] }
  for (const o of sorted) {
    if (!WAITING.has(o.status) || o.status === 'inflight') continue
    if (held.has(`${o.entity}|${o.clientId}`)) continue // the record is in conflict: the user decides first
    const why = poisonedBy(o.opId, new Set())
    if (why) {
      if (o.status !== 'blocked') plan.toBlock.push({ opId: o.opId, reason: why })
      continue
    }
    if (o.status === 'blocked') plan.toUnblock.push(o.opId)
    const ready = (deps.get(o.opId) ?? []).every((d) => byId.get(d)?.status === 'applied')
    const due = o.status !== 'failed_retryable' || (o.nextAttemptAt ?? 0) <= now
    if (ready && due) plan.runnable.push(o)
  }
  return plan
}

/** Earliest time a waiting retry becomes due, so the engine can wake itself up. */
export function nextWake(ops: OpMeta[]): number | null {
  const times = ops.filter((o) => o.status === 'failed_retryable' && o.nextAttemptAt).map((o) => o.nextAttemptAt!)
  return times.length ? Math.min(...times) : null
}
