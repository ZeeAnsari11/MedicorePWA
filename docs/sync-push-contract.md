> **SUPERSEDED by `docs/PLAN.md`.** The project now mirrors the existing Medicore REST API with a read cache and a queued-request replay; this custom sync contract is no longer the direction and is kept only for reference.

# Sync push contract (v1) — APPROVED

Status: **approved (client-generated IDs; PWA-only for F6; customers first).** Nothing is implemented on the server. The PWA side (`SyncTransport`
in `src/sync/transport.ts`) already speaks this shape; an HTTP adapter and a contract test-suite will be
built against it once it is approved. The Medicore backend is **not** modified by this document.

## 0. Findings that shaped this contract

- The backend has **no sync/outbox/idempotency endpoint**. Business routes are plain REST
  (`POST /customers`, `PATCH /customers/:id`, `DELETE /customers/:id`), tenant taken from the JWT,
  permissions via `@RequirePermission`, branch via `resolveCreateBranch`.
- `Medicore/docs/architecture-decisions.md` recommends, for offline-capable entities: **client-generated IDs**
  and **soft deletes (`deletedAt`)**. *Correction (found while writing the F7 pull contract):* the Customer
  schema already has a UUIDv7 `_id` and `deletedAt` and mongoose timestamps. What is still missing is the
  create DTO/controller accepting a client-supplied id (the REST `DELETE` still goes through the service's
  delete path) and the sync endpoint itself.
- Errors are Nest-style JSON `{ statusCode, message: string | string[], error }`. `apiFetch` already maps
  these to `ApiError`.

## 1. Design principles

1. **Idempotent by `opId`.** Every op carries a UUIDv7 `opId`. The server stores `(tenantId, opId) → outcome`
   and replays the stored outcome for any repeat. This is what makes crash-resend safe (F5 relies on it).
2. **One op per request in v1.** Simple, easy to retry, per-op status codes. Batching is a later optimisation
   (see §9) and does not change semantics.
3. **Server derives scope from the token, never from the body.** `tenantId`/`userId` in the body, if sent,
   are only cross-checked; mismatch → `403 scope_mismatch` (op `rejected`, never applied).
4. **Client-generated entity IDs are the default** (backend ADR). The server accepts the client's id for
   creates, so no id rewriting is needed. `canonicalId` exists only for entities the server must still
   assign (legacy ObjectId collections) — the F5 alias machinery handles that case.
5. **Never lose data on ambiguity.** Anything not an explicit, final server verdict is treated as retryable.

## 2. Endpoint

```
POST /sync/ops
Authorization: Bearer <access token>
Content-Type: application/json
Idempotency-Key: <opId>            // header mirrors body.opId; mismatch → 400
X-Sync-Contract: 1
```

### Request body

```jsonc
{
  "opId": "0190…",                 // UUIDv7, idempotency key, immutable across retries/edits-before-send
  "type": "customer.create",       // "<entity>.<verb>", registered server-side; unknown → 422 unknown_op_type
  "entity": "customers",           // collection
  "clientId": "0190…",             // entity id as known to the client (create: becomes the id)
  "payload": { },                  // verb-specific, validated by the same DTOs as the REST routes
  "expect": { "updatedAt": "…" },  // optional optimistic-concurrency token (updates/deletes), see §5
  "preconditions": { },            // optional, verb-specific
  "dependsOn": ["0190…"],          // informational; the client already guarantees order (see §6)
  "opSchemaVersion": 1,
  "createdAt": 1732550000000,      // client clock, informational only, never used for ordering/conflicts
  "deviceId": "0190…",
  "branchId": "…"                  // same semantics as the REST `branchId` field
}
```

Size limit: 256 KiB body → `413 payload_too_large` (rejected). No attachments in v1.

### Response

Every *final or retryable verdict* is returned as JSON with a `status` discriminator. HTTP code is secondary
information for proxies/monitoring; the client branches on `status`.

```jsonc
// 200 — applied for the first time
{ "status": "applied",   "opId": "…", "canonicalId": "…?", "result": { }, "serverUpdatedAt": "…", "serverTime": "…" }

// 200 — repeat of an op already applied (replays the stored outcome, same fields as above)
{ "status": "duplicate", "opId": "…", "canonicalId": "…?", "result": { }, "serverUpdatedAt": "…", "serverTime": "…" }

// 409/422/403 — final refusal; the op will never succeed unchanged
{ "status": "rejected",  "opId": "…", "code": "validation_failed", "message": "Phone is invalid", "fields": { "phone": "…" } }

// 429/503 — try again later
{ "status": "retryable", "opId": "…", "code": "rate_limited", "retryAfterMs": 30000 }
```

`result` is the same entity representation the REST route returns (e.g. `toCustomerResponse`), so the client
can refresh its local row without a second request.

## 3. Outcome mapping (server → client `PushOutcome`)

| HTTP | body.status | Client outcome | Op ends as |
|---|---|---|---|
| 200 | `applied` | `applied` | `applied` |
| 200 | `duplicate` | `duplicate` | `applied` |
| 400 (bad shape), 403 `scope_mismatch`/`forbidden`, 404 `entity_not_found`, 409 `conflict`, 413, 422 | `rejected` | `rejected` | `rejected` (user must edit/retry/discard) |
| 401 | — (no body needed) | `auth` | stays `pending`; sign-in prompt |
| 408, 425, 429, 500, 502, 503, 504 | `retryable` or none | `retryable` (+`retryAfterMs` from body or `Retry-After`) | `failed_retryable` |
| network failure / timeout / unparseable 2xx | — | `retryable`, `network: true` | `failed_retryable` |
| any other status | — | `retryable` (unknown ⇒ never final) | `failed_retryable` |

A `2xx` whose body lacks a valid `status` is **retryable**, not applied: we only mark `applied` on an
explicit confirmation.

### Rejection codes (stable strings, v1)

`validation_failed`, `unknown_op_type`, `unsupported_schema_version`, `scope_mismatch`, `forbidden`
(permission missing), `branch_forbidden`, `entity_not_found`, `conflict` (expect mismatch),
`dependency_missing`, `payload_too_large`, `plan_limit`, `period_closed` (accounting). Unknown codes are
treated as `rejected` with the message shown to the user.

## 4. Idempotency semantics (server obligations)

- Record `(tenantId, opId)` **in the same transaction as the business write** (or make the write itself
  keyed on it). A crash between write and record must be impossible; otherwise a resend double-applies.
- Same `opId` + same body hash → replay stored outcome (`duplicate`). Retention ≥ 30 days.
- Same `opId` + **different** body → `422 rejected` code `opid_reuse`. (The client never edits an op after
  it was sent, so this indicates a bug; fail loudly instead of guessing.)
- Concurrent duplicates: second request waits for or receives `retryable` (`409`-free), never a second apply.
- `rejected` verdicts are also stored, so a resend returns the same refusal.
- `retryable` verdicts are **not** stored.

## 5. Conflicts (push side only)

- Creates never conflict on id (UUIDv7 collision ≈ impossible); a create whose `clientId` already exists with
  a *different* `opId` → `rejected` `conflict`.
- Updates/deletes may send `expect.updatedAt`. Mismatch → `rejected` `conflict`, response includes the
  current server entity in `result` so the Sync Center can show "yours vs theirs" (UI is F7+).
- Without `expect`, last-write-wins on whole-field patches. Which verbs require `expect` is decided per
  module, not globally.
- Client clocks are never used to resolve conflicts.

## 6. Ordering

The client sends **sequentially**, parent before child (F5), and one op at a time per entity id.
Therefore the server may assume dependencies were applied, but must still validate references and answer
`rejected` `dependency_missing` instead of creating dangling data. No cross-request ordering guarantees are
required of the server.

## 7. Tenant / user isolation

- Tenant and user come from the JWT only. Branch rules identical to REST (`resolveCreateBranch`).
- Permission check = the REST route's `@RequirePermission` for that `type`; the op is rejected `forbidden` if
  the user lost the permission while offline (the client then keeps the op for the user to discard).
- Idempotency records are keyed by tenant; one tenant's `opId` can never replay another's outcome.
- An op created by user A is never accepted on user B's token (`ownerUserId` is checked against the JWT).

## 8. Versioning

`X-Sync-Contract: 1` request header; `opSchemaVersion` per op. Server answers `426`/`rejected`
`unsupported_schema_version` for versions it cannot read; the client keeps the op (rejected ≠ deleted).
Additive response fields are allowed within v1; clients ignore unknown fields.

## 9. Explicitly out of scope for v1

Batch endpoint (`POST /sync/ops:batch`, array in/out, per-item verdicts — same semantics, added only if
latency demands), pull/delta endpoints and cursors (separate contract, F6 part 2), attachments, websocket
push, tombstone retention policy.

## 10. Backend work this implies (NOT done, needs your go-ahead)

1. `SyncModule` with `POST /sync/ops`, an op-type registry mapping `customer.create` etc. to the existing
   service methods, and a `sync_ops` collection (`tenantId+opId` unique index, body hash, outcome, ttl).
2. Per-entity: accept a client-supplied id on create (Customer schema already uses UUIDv7 `_id` and has
   `deletedAt`; the DTO/controller path does not yet take an id).
3. Transactionality: Mongo transactions need a replica set — confirm deployment/local setup has one,
   otherwise use an upsert-keyed write per entity and document the residual window.

## 11. Decisions (resolved)

- **A. Id strategy:** client-generated UUIDv7 ids. `canonicalId` stays supported but unused for customers.
- **B. Backend:** F6 is PWA-only. `src/test/contract-server.ts` is the executable reference of this contract;
  the real backend must pass the same behaviours when built (§10).
- **C. First module:** customers.
