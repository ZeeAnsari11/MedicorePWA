/**
 * What the pull side reads (docs/sync-pull-contract.md). `entities` feeds are incremental (cursor); a `derived`
 * feed is always a full snapshot of read-only fields that are computed on the server (e.g. ledger balances) and
 * are merged onto existing rows without touching their sync state.
 */
export type PullCollection = { name: string; entity: string; kind: 'entities' | 'derived' }

export const PULL_COLLECTIONS: PullCollection[] = [
  { name: 'customers', entity: 'customers', kind: 'entities' },
  { name: 'customer_balances', entity: 'customers', kind: 'derived' },
]

/** Fields the server computes. A pulled entity version never overwrites them; only a derived feed does. */
export const DERIVED_FIELDS = ['outstandingBalance'] as const
