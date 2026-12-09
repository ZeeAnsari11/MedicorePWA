import type { OutboxStatus } from '@/db'

/**
 * The only legal outbox moves. `applied` is terminal; `rejected` leaves only through an explicit user action
 * (edit or retry). Everything else is driven by the engine.
 */
const ALLOWED: Record<OutboxStatus, OutboxStatus[]> = {
  pending: ['inflight', 'blocked', 'rejected'],
  inflight: ['applied', 'rejected', 'failed_retryable', 'pending'],
  failed_retryable: ['inflight', 'pending', 'blocked', 'rejected'],
  blocked: ['pending', 'rejected'],
  rejected: ['pending'],
  applied: [],
}

export class IllegalTransitionError extends Error {
  constructor(readonly from: OutboxStatus, readonly to: OutboxStatus) {
    super(`Operation cannot move from ${from} to ${to}`)
    this.name = 'IllegalTransitionError'
  }
}

export const canTransition = (from: OutboxStatus, to: OutboxStatus) => ALLOWED[from].includes(to)

export function assertTransition(from: OutboxStatus, to: OutboxStatus): void {
  if (!canTransition(from, to)) throw new IllegalTransitionError(from, to)
}

/** States in which the user may still change or retry an op (never while it is being sent, never once applied). */
export const EDITABLE: OutboxStatus[] = ['pending', 'failed_retryable', 'rejected', 'blocked']
