> **SUPERSEDED by `docs/PLAN.md`.** The project now mirrors the existing Medicore REST API with a read cache and a queued-request replay; this custom sync contract is no longer the direction and is kept only for reference.

# Sync pull contract (v1) — APPROVED

Status: **approved (decisions A–E as recommended; F7 PWA-only).** Nothing is implemented on the server. Companion to `sync-push-contract.md` (same
`X-Sync-Contract: 1` header, same auth, same error vocabulary). The PWA is built and tested against the in-repo
contract server (`src/test/contract-server.ts`, extended for pull); the Medicore backend is **not** modified.

## 0. What the backend already gives us (checked)

- Customer is branch-scoped (`BRANCH_SCOPED`), has UUIDv7 `_id`, `deletedAt` (soft delete), and
  mongoose `timestamps` (`createdAt`/`updatedAt`). So tombstones and a change timestamp already exist.
- `GET /customers` hides soft-deleted rows and returns `outstandingBalance`, which is **ledger-derived** (not a
  field on the document) — a balance can change without the customer document changing.
- Reads are branch-scoped by the same rules as REST: branch users are forced to their own branch; admins use
  `X-Branch-Id` (a branch id or `all`).
- `GET /realtime/stream` (SSE) already emits `{ topics }` change hints per tenant/branch ("refetch via normal APIs").
- No pull/delta/cursor endpoint exists.

## 1. Principles

1. **Pull never destroys unsent local work.** Rows with unconfirmed ops are never overwritten; a differing
   server version is stored beside them as a conflict candidate (§6).
2. **Idempotent and resumable.** Pages are applied by upsert keyed on `(collection, id)`; the cursor is advanced
   *after* the page is stored. A crash re-pulls the same page harmlessly.
3. **Server is authoritative for server-derived fields** (`totalDue`, `outstandingBalance`, `advanceSeq`,
   `createdAt`, `updatedAt`, `tenantId`). The client never sends them (push §2) and always accepts them.
4. **Scope comes from the token (+ `X-Branch-Id` for admins), never from query params**, exactly like REST.
5. **Anything unclear is retryable**; nothing is deleted locally on a guess.

## 2. Endpoint

```
GET /sync/pull/{collection}?cursor=<opaque|empty>&limit=200
Authorization: Bearer <token>
X-Branch-Id: <branchId|all>          // admins only, same semantics as REST reads
X-Sync-Contract: 1
```

`collection` in v1: `customers`. Unknown → `404 {status:"rejected",code:"unknown_collection"}`.
Permission = the REST list permission for that collection (customers: `customers:read` **or** `sales:create`);
missing → `403 forbidden`.
`limit`: default 200, max 500; response body ≤ 1 MiB (server shortens the page if needed).

### Response `200`

```jsonc
{
  "status": "ok",
  "collection": "customers",
  "mode": "snapshot" | "delta",      // snapshot: cursor was empty (initial/full); delta: changes since cursor
  "items": [
    { "id": "0190…", "updatedAt": "2026-…Z", "deleted": false, "data": { /* same shape as REST response */ } },
    { "id": "0190…", "updatedAt": "2026-…Z", "deleted": true  }            // tombstone: no data
  ],
  "cursor": "opaque",                // position AFTER the last item of this page (echo input cursor if items is empty)
  "hasMore": true,                   // call again with `cursor` immediately
  "serverTime": "2026-…Z",
  "settledThrough": "2026-…Z",       // everything with updatedAt <= this is included in the feed (see §3, §5)
  "snapshotComplete": true           // snapshot mode only: set on the last page (see §5)
}
```

- `items` are ordered by the change position and **never repeat within a stream**, but may repeat across
  requests (overlap, §3); the client treats `(id, updatedAt)` as the identity of a version.
- `snapshot` mode lists live (non-deleted) rows only; **no tombstones**. `delta` mode includes tombstones.
- Unknown fields in `data` are stored and preserved by the client (additive evolution within v1).

### Errors

| HTTP | Body | Client behaviour |
|---|---|---|
| 401 | — | pause, ask for sign-in; keep all data |
| 403 | `{status:"rejected",code:"forbidden"}` | mark collection "no access"; keep local data; retry only after next sign-in/permission refresh (no backoff loop) |
| 410 | `{status:"rejected",code:"cursor_expired"}` | discard **cursor only**, start a snapshot (§5) |
| 400 | `{code:"bad_cursor"}` | same as 410 (cursor only discarded) |
| 408/425/429/5xx, network, unparseable 2xx | — / `{status:"retryable",retryAfterMs}` | backoff, keep cursor |

## 3. Cursor (decision A)

Opaque to the client. Recommended server construction: keyset on `(updatedAt, _id)`:
`updatedAt > t OR (updatedAt = t AND _id > id)`, restricted to `updatedAt <= serverNow - 2s` (**settle lag**) so
a write that committed slightly late with an earlier timestamp is not skipped, and the client sends back the
cursor of the **last item** while the server may re-serve items inside the lag window. Duplicates are harmless
(§2). Index: `{ tenantId, branchId, updatedAt, _id }`.
Alternative (needs server-side counter on every write): a per-tenant monotonic `syncSeq`.

**The cursor encodes the mode.** A cursor handed out in the middle of a snapshot makes the server keep answering
`mode:"snapshot"` (live rows only, ending with `snapshotComplete`); only the cursor of the final snapshot page is a
delta cursor. This is what lets an interrupted snapshot resume and still finish with a safe removal sweep (§5).
An empty snapshot returns a delta cursor at `settledThrough`. A client never interprets a cursor.

The cursor is only valid for the same `(collection, tenant, branch scope)`. The client stores it keyed
`customers|<scope>` where scope is the branch id or `all` (`cursors` table already keyed by string).

## 4. Derived data: balances (decision B)

`outstandingBalance` can change with no customer update, so a document feed would miss it. Proposal: a
second collection `customer_balances`, **always a full snapshot** (`mode:"snapshot"`, small: `{id, outstandingBalance}`
per customer), fetched on every pull cycle. The client writes it onto `customers` rows as read-only display
fields and never queues ops for it. (Alternative: the server bumps `updatedAt` on every ledger posting — more
invasive, more traffic.)

## 5. Initial sync, resets, and tombstone retention

- Empty cursor ⇒ `snapshot`, paged until `snapshotComplete`. While paging, the client records the ids it saw.
- **On `snapshotComplete`**, local rows with `syncState = 'server'` for that scope that were **not** in the
  snapshot **and whose `serverUpdatedAt <= settledThrough`** are removed (deleted/forgotten server-side). The
  `settledThrough` guard protects a row we just confirmed that is still inside the server's settle window. A
  response without `settledThrough` never triggers a sweep. Rows are in scope when their `branchId` equals the
  branch scope (or the scope is `all`). Rows with `local` or `conflict` state are **never**
  removed by a snapshot; they are flagged as conflict candidates with `remote: deleted`.
- An interrupted snapshot keeps its progress (cursor advances per page) but the removal sweep runs only after
  `snapshotComplete`, so a half-finished snapshot can never delete anything.
- Tombstones are retained ≥ 90 days. A client offline longer gets `410 cursor_expired` and re-snapshots, which
  recovers deletions through the sweep above.

## 6. Merge rules (client)

For each incoming version `v` of row `r`:

| Local state | Rule |
|---|---|
| no row | insert (`syncState:'server'`, `serverUpdatedAt=v.updatedAt`); tombstone ⇒ nothing to insert |
| `server`, `v.updatedAt` ≤ stored | ignore (stale/overlap/echo of our own push) |
| `server`, newer | replace data, advance `serverUpdatedAt`; tombstone ⇒ `deleted:true` |
| `local` (unconfirmed ops) and `v.updatedAt` == the version those ops were based on | ignore (echo) |
| `local` and `v` differs from that base | **keep local data and ops untouched**; store `remote = {data, updatedAt, deleted}` on the row; `syncState:'conflict'`; **do not** advance the `expect` token of queued ops |
| `conflict`, newer `v` | replace `remote` with the latest (user always sees the freshest "theirs") |

Own pushes echo back through pull; they are recognised by `serverUpdatedAt` equality and are no-ops.
Because queued ops keep their old `expect.updatedAt`, the server will answer `rejected conflict` (push §5) if the
user does nothing — the conflict is always surfaced, never silently resolved either way.

### Conflict resolution (decision C) — whole record, user decides

Conflict screen shows **yours vs theirs** field by field (read-only diff). Actions:
- **Keep mine:** re-base — set queued ops' `expect.updatedAt` to `remote.updatedAt`, clear `remote`, resend. If
  `remote` is a tombstone, keep-mine becomes "re-create" (a new `customer.create` with the same id is rejected by
  the server, so v1 offers only *Take theirs* or *Discard mine* for remote-deleted rows).
- **Take theirs:** discard the unsent ops for that row (explicit confirm, logged), adopt `remote`, `syncState:'server'`.
- Per-field auto-merge is **out of scope** for v1.

## 7. Sync pass ordering and triggers

One pass = **push everything runnable, then pull** (so our own writes are acknowledged before we read, and echoes
are recognised). Same single-flight lock as push. Pull does not run after an `auth`/`offline` push stop.
Triggers: app start, going online, after any push pass that applied something, every 5 min while visible, manual
"Sync now". SSE (`/realtime/stream`) as an extra *hint* is deferred (decision E): `EventSource` cannot send the
Bearer header, so it needs a fetch-stream reader; polling is the baseline and always works.

## 8. Tenant / user isolation

Tenant from the JWT only; branch rules as REST; the local database is already per tenant+user, and cursors/rows
live inside it. Switching branch scope uses a different cursor key; rows from other branches stay in the local DB
but the list is filtered by the selected scope (decision D). Permission loss ⇒ `403` ⇒ local data kept, marked stale.

## 9. Out of scope for v1

Other collections (products, sales…), per-field merge, SSE hint, selective/partial sync, pulling attachments,
compaction of old tombstones locally.

## 10. Backend work this implies (NOT done, needs your go-ahead)

1. `GET /sync/pull/customers` with the keyset query, settle lag, tombstones (`deletedAt` already exists), branch
   scoping reused from REST, index `{tenantId, branchId, updatedAt, _id}`.
2. `customer_balances` snapshot endpoint (or alternative B).
3. Tombstone retention policy (≥ 90 days; no hard-delete job before that).

## 11. Local data changes (PWA only, no migration) — as built

(Built as described. `CursorRow` also carries `snapshot?: boolean`; ids seen during an unfinished snapshot are kept in
`meta` under `pullSeen|<cursor key>`. Records in conflict are *held*: their queued ops are not sent until the user
resolves them, in addition to the server's own `expect` check. A push refused as `conflict` also stores the server
version from the response as "theirs".)

### Original note

`EntityRow` gains an optional non-indexed `remote?: { data, updatedAt, deleted }` field and `baseUpdatedAt`
bookkeeping stays in the existing `serverUpdatedAt`; cursors use the existing `cursors` table. No Dexie schema
version bump is needed.

## 12. Decisions needed from you

- **A. Cursor:** `(updatedAt,_id)` keyset + 2 s settle lag (recommended) vs server `syncSeq` counter.
- **B. Balances:** separate full-snapshot `customer_balances` feed (recommended) vs bump `updatedAt` on ledger writes.
- **C. Conflicts:** whole-record, keep-local-and-store-remote, user chooses (recommended) vs per-field auto-merge.
- **D. Branch scope:** one cursor per branch scope, local list filtered by selected branch (recommended).
- **E. SSE hint:** defer (recommended) vs include in F7.
- **F. Backend:** keep F7 PWA-only against the contract server (as in F6), or approve the §10 backend work?
