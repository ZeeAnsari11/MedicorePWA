import type { OutboxOp } from '@/db'
import type { PushOutcome, SyncTransport } from '@/sync/transport'

/** In-memory stand-in for the server contract: de-duplicates by opId and assigns ids to creates. */
export class FakeServer implements SyncTransport {
  available = true
  /** opId → what was acknowledged (the server's memory). */
  applied = new Map<string, { canonicalId?: string }>()
  /** Every push attempt, in order (including resends). */
  sent: OutboxOp[] = []
  assignIds = true
  /** Return an outcome to override the default behaviour for one push. */
  handler?: (op: OutboxOp, attempt: number) => PushOutcome | Promise<PushOutcome> | undefined
  private n = 0

  get sentIds() {
    return this.sent.map((o) => o.opId)
  }

  async push(op: OutboxOp): Promise<PushOutcome> {
    this.sent.push(structuredClone(op))
    const forced = await this.handler?.(op, this.sent.length)
    if (forced) return forced
    const seen = this.applied.get(op.opId)
    if (seen) return { kind: 'duplicate', canonicalId: seen.canonicalId }
    const canonicalId = this.assignIds && op.type.endsWith('.create') ? `srv-${++this.n}` : undefined
    this.applied.set(op.opId, { canonicalId })
    return { kind: 'applied', canonicalId }
  }
}
