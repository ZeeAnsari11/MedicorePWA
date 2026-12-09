> **SUPERSEDED by `docs/PLAN.md`.** The project now mirrors the existing Medicore REST API with a read cache and a queued-request replay; this custom sync contract is no longer the direction and is kept only for reference.

# Products & stock contract (v1) — FINAL, awaiting sign-off on §13

Extends `sync-push-contract.md` and `sync-pull-contract.md` (same headers, auth, error vocabulary, idempotency,
cursor and merge rules unless this document says otherwise). **No F8 implementation code exists yet.**

## 0. Decisions (all resolved)

| | Decision |
|---|---|
| A | Products are **read-only on the device**. No product create/edit/delete in F8. |
| B | Stock = **deltas + local projection**. Server-confirmed stock and pending local adjustments are shown **separately**; projected stock is never presented as confirmed. |
| C | Recounts (`set`) are **online-only**. No offline absolute overwrite exists in the sync protocol. |
| D | The stock-movement ledger is **not pulled**. |
| E | **Cost price (`cp`) and purchase price (`purchasePrice`) are permission-gated on the server, in sync responses as well as the UI.** Parity with the existing REST weakness is explicitly *not* a goal (§3). |
| F | Products/batches incremental; products fully re-read every 7 days; manufacturers/categories full snapshot at most every 10 min. |
| G | **Additive backend work approved.** The existing Medicore backend and business rules stay the source of truth; no parallel inventory implementation (§10). |

## 1. What the backend already does (checked in `/Users/mac-16/Desktop/Medicore`)

- **Product**: ObjectId `_id`, no soft delete (`status`), branch-owned, REST create/update only (no delete).
- **Batch**: UUIDv7 `_id`, `deletedAt`, timestamps, branch-owned, unique `(tenant, branch, product, batchNumber)`.
  **StockMovement**: append-only ledger, UUIDv7 `_id`.
- **`BatchesService.applyAdjustment`** (`POST /inventory/adjustments`, `inventory:adjust`) runs in **one Mongo
  transaction**: product must exist in the tenant+branch; find batch by natural key; existing batch with a different
  expiry date → 400; `subtract` on a missing batch → 400; `add` = `$inc` (or create); `subtract` = atomic
  `quantity >= n` guard else 400 "does not have enough quantity"; `set` overwrites; a movement row is written.
  These rules are **kept as they are** and are reused, not copied.
- **Permissions**: `PermissionResolverService.has(user, key)` reads the user's **current** state from the database
  (not the JWT) and lets tenant super-admins through. Precedent for server-side cost gating:
  `ssr.controller.ts` uses `has(user, 'ssr:view_cost')`. `sales:view_prices` ("View TP / CP / RP", nobody by default)
  and `products:edit_prices` exist; the web UI uses them for display/edit gating only.
- **Finding (existing, not changed by F8):** REST `GET /products` returns `cp` and REST batch endpoints return
  `purchasePrice` to anyone with the read permission. The web app consumes these fields (product form, purchase and
  sale entry rows), so changing REST would risk breaking web/desktop/Android. F8 does **not** touch REST; the new
  sync endpoints are gated (§3). Fixing REST is a separate follow-up (§13 U2).
- Backend is a git repo, clean, branch `creating_PWA`; e2e tests use `mongodb-memory-server` (run locally).

## 2. Scope

**In:** pull `products`, `batches`, `manufacturers`, `categories`; push one op type `stock.adjust` (**add / subtract
only**); local stock projection; Products and Stock screens; adjust form; **online recount** through the existing REST
endpoint; backend sync module (§10).
**Out:** product/manufacturer/category writes, movement history, transfers, purchases, sales, offline recounts,
changes to existing REST responses.

## 3. Field visibility (decision E)

**Cost fields** = `products.cp`, `batches.purchasePrice`. A caller may receive them only if the **server** finds, at
request time, that the user is an admin OR has `products:edit_prices` OR has `sales:view_prices` (see §13 U1; the
final key list is the one open item). Selling prices `tp`/`rp`/`sellingPrice` are not gated in F8 (§13 U3).

Server rules:
1. Applies to **every** sync response that can carry a cost field: pull items, `stock.adjust` `result`, conflict/replay
   bodies. Unauthorised fields are **omitted** (key absent), never `null` or `0`.
2. Evaluated per request with the resolver (fresh from DB), never from the JWT or any value the client sends.
3. Each pull page includes `hiddenFields: ["cp"]` (the cost fields withheld from *this caller* for this collection;
   `[]` when none). Additive to the pull envelope.
4. A stored idempotent replay is **re-filtered for the current caller** before it is returned.

Client rules:
5. **Absent ≠ zero.** A missing cost field renders "—" and is never defaulted, summed or sent back.
6. The client remembers the last `hiddenFields` signature per cursor key. **If it changes in either direction** the
   client (a) strips the now-hidden keys from every local row of that collection (including any `remote` copy), and
   (b) drops the cursor so the next pull is a full re-snapshot (rows kept until proven gone) — otherwise newly
   permitted users would never receive values for unchanged rows.
7. UI hides cost inputs/columns unless the cached permissions allow them; the cache is only a hint, the server decides.
8. Cost fields stay in the dormant L2 sealed field lists (`products.cp` existing, `batches.purchasePrice` added).

## 4. Pull (extends pull contract §2; one cursor key per `<collection>|<scope>`)

| collection | feed | ids | tombstones | scope | read permission (any of) |
|---|---|---|---|---|---|
| `products` | delta, keyset `(updatedAt,_id)`, **forced full re-snapshot every 7 days** | ObjectId | none (`status`) | branch | `products:read`, `purchases:create`, `sales:create`, `inventory:adjust` |
| `batches` | delta, keyset | UUIDv7 | yes (`deletedAt`) | branch | `inventory:read`, `sales:create` |
| `manufacturers` | **reference**: always full snapshot, client throttle 10 min | ObjectId | none | tenant (shared + branch) | `manufacturers:read`, `products:read` |
| `categories` | **reference**: same | ObjectId | none | tenant | `products:read` |

Request/response: exactly pull contract §2 plus `hiddenFields`. Example (`batches`, user without cost permission):

```jsonc
GET /sync/pull/batches?cursor=…&limit=200     X-Sync-Contract: 1   [X-Branch-Id for admins]
200 {
  "status":"ok","collection":"batches","mode":"delta","cursor":"…","hasMore":false,
  "settledThrough":"2026-…Z","serverTime":"2026-…Z","hiddenFields":["purchasePrice"],
  "items":[
    {"id":"0190…","updatedAt":"2026-…Z","deleted":false,
     "data":{"id":"0190…","productId":"66f…","branchId":"66a…","batchNumber":"B-2291","expiryDate":"2027-03-31T00:00:00.000Z",
             "quantity":40,"sellingPrice":45,"receivedAt":"2026-…Z","purchaseId":null,"deletedAt":null,"updatedAt":"2026-…Z"}},
    {"id":"0190…","updatedAt":"2026-…Z","deleted":true}
  ]}
```
Product data: `id, name, genericName, manufacturerId, categoryId?, barcode?, unit, packing?, tp, [cp], rp?, status, minStockLevel?, branchId, updatedAt`.
Batch data as above, `purchasePrice` only when permitted. Manufacturer: `id, name, country?, branchId?, isActive`. Category: `id, name`.

Errors (unchanged from pull §2): 401 → sign-in; 403 `forbidden` → that collection is skipped, local data kept, other
collections continue; 410/400 cursor → cursor dropped only; 429/5xx/network → backoff with cursor kept.

**Merge mode `server-wins`** (new, per collection) for all four: the incoming version replaces the local row, never
conflicts, never touches the outbox; `adoptConflictResult` does not apply. Reference feeds run the pull-contract §5
removal sweep on every successful snapshot; branch-scope sweep rule: in scope when `data.branchId` equals the scope,
is absent, or the scope is `all`.

## 5. Push: `stock.adjust` (extends push contract; `set` is NOT accepted)

```
POST /sync/ops     Authorization: Bearer …   Idempotency-Key: <opId>   X-Sync-Contract: 1
{
  "opId": "<uuidv7>",
  "type": "stock.adjust",
  "entity": "batches",
  "clientId": "<uuidv7>",           // existing batch id, or a client-proposed id for a batch not yet on the server
  "branchId": "<ObjectId>",         // same rules as REST resolveCreateBranch
  "payload": {
    "productId": "<ObjectId>",
    "batchNumber": "B-2291",
    "expiryDate": "2027-03-31",
    "operation": "add" | "subtract",
    "quantity": 12,
    "purchasePrice": 40.5,          // optional; written as REST does; see §3 for the response
    "sellingPrice": 45,             // optional
    "reason": "Opening stock",      // optional
    "movementId": "<uuidv7>"        // becomes StockMovement._id
  },
  "dependsOn": ["<opId>", …],       // see §8
  "opSchemaVersion": 1
}
```

### 5.1 Validation (server; each failure is a stored `rejected` verdict unless noted)

| # | Rule | Code | HTTP |
|---|---|---|---|
| 1 | token valid; user active (fresh from DB) | — | 401 |
| 2 | `X-Sync-Contract` = 1, `Idempotency-Key` = `opId`, body ≤ 256 KiB, `opSchemaVersion` = 1 | `validation_failed` / `unsupported_schema_version` / `payload_too_large` | 400/422/413 |
| 3 | `type` is `stock.adjust` | `unknown_op_type` | 422 |
| 4 | user has `inventory:adjust` (resolver) | `forbidden` | 403 |
| 5 | branch resolved by REST's `resolveCreateBranch` (branch users pinned; admins must name one) | `branch_forbidden` | 403 |
| 6 | `operation` ∈ {add, subtract}; **`set` → refused** | `offline_set_not_allowed` | 422 |
| 7 | `quantity` is a finite number > 0, exactly as sent (never rounded or clamped); `purchasePrice`/`sellingPrice` ≥ 0; `batchNumber`, `productId`, `expiryDate` (YYYY-MM-DD), `movementId`, `clientId` well-formed (same DTO rules as `CreateBatchAdjustmentDto`) | `validation_failed` (+`fields`) | 422 |
| 8 | product exists in this tenant **and** branch | `entity_not_found` (`details.what:"product"`) | 404 |
| 9 | existing batch (natural key) has a different expiry date | `expiry_mismatch` | 422 |
| 10 | `subtract` and no such batch | `entity_not_found` (`details.what:"batch"`) | 404 |
| 11 | `subtract` and `quantity` > current batch quantity (atomic guard) | `insufficient_stock` (`details:{batchNumber,requested,available}`) | 422 |
| 12 | `clientId` already used by a *different* batch (other natural key) | `conflict` | 409 |

Rules 8–11 are the **existing `applyAdjustment` rules and messages, executed by that same method.** The sync handler
does not reimplement stock arithmetic.

### 5.2 Server algorithm (one MongoDB transaction)

1. Look up `sync_ops (tenantId, opId)`. Found: same user + same body hash → return the stored verdict (re-filtered per
   §3) as `duplicate` for `applied`, unchanged for `rejected`; different user or hash → `rejected opid_reuse` (422).
2. Else, **inside one transaction**: call the existing adjustment logic with the supplied session →
   find-or-create batch (`_id = clientId` when creating) → apply → write movement (`_id = movementId`) → **insert
   the `sync_ops` row (verdict, user, branch, body hash)**. Either all commit or none. A crash can never leave a
   batch change without its idempotency record, or vice versa.
3. Validation failures (§5.1 rows 6–12) are recorded as `rejected` verdicts in `sync_ops` (outside the stock
   transaction) so a resend returns the same refusal. Transient failures (transaction conflict, timeouts, DB errors)
   are **not** stored and return `retryable`.
4. Concurrent duplicates of one `opId`: the unique index `(tenantId, opId)` makes the second writer fail its
   transaction; it answers `retryable` and the next attempt replays the stored verdict. Never a double apply.

### 5.3 Responses

```jsonc
// 200 applied (first time)  /  "duplicate" (replay)
{ "status":"applied","opId":"…","canonicalId":"<actual batch id>",
  "result":{ /* batch, shape of §4, quantity AFTER this op; cost fields filtered per §3 */ },
  "serverUpdatedAt":"2026-…Z","serverTime":"2026-…Z" }

// 422 rejected — insufficient stock
{ "status":"rejected","opId":"…","code":"insufficient_stock",
  "message":"Batch \"B-2291\" does not have enough quantity to subtract 12 (available 5)",
  "details":{"batchNumber":"B-2291","requested":12,"available":5} }

// 503 retryable
{ "status":"retryable","opId":"…","code":"transaction_conflict","retryAfterMs":2000 }
```
`canonicalId` is **always** present: equal to `clientId` when the client's id was used, different when the batch
already existed under another id (the PWA then re-keys through the F5 id-alias path). Error mapping on the client is
push contract §3 plus the new codes above; `details` is shown to the user and never altered.

## 6. Recount (decision C): online-only, existing endpoint

- Uses the **existing** `POST /inventory/adjustments` with `operation:"set"`, directly (not through the outbox).
- UI preconditions: online; **no unsent adjustment exists for that batch** (otherwise show "Sync pending adjustments
  first"); user has `inventory:adjust`. After success the local batch row is replaced by the response (confirmed).
- No new server logic. **Known, preserved limitation:** REST `set` has no version guard, so a recount can overwrite a
  concurrent change from another device. It stays online-only until server-side versioning exists (future work).
- The sync endpoint refuses `set` (§5.1 row 6) so an offline absolute overwrite is impossible by construction.

## 7. Local model and projection (decision B)

Definitions, per batch `b` (all numbers exactly as entered; never rounded):

- `confirmed(b)` = `row.quantity` from the last server data (pull, push result, or online recount). **Only server
  data ever writes it.** Local ops never touch it.
- `pendingDelta(b)` = Σ over unsent adjustments on `b` (statuses `pending`, `inflight`, `failed_retryable`,
  `blocked`) of `+q` for `add`, `−q` for `subtract`. **`rejected` ops are excluded** and listed separately.
- `afterSync(b)` = `confirmed(b) + pendingDelta(b)` — labelled **"After sync (estimate)"**, never "stock".
- Product totals: `confirmed(p)` = Σ `confirmed(b)` over its non-deleted batches in scope; `pendingDelta(p)`,
  `afterSync(p)` likewise. Low-stock compares `minStockLevel` against **confirmed** (and also shows when
  `afterSync` would cross it).
- A batch created offline has no server row: `confirmed = 0` shown as "New batch — not on server yet", `pendingDelta = +q`.
- `afterSync < 0` is displayed as a warning ("this would be refused"), **never clamped, never auto-reduced**.

Display rules (each stock line, list and detail): **Confirmed `40`** · **Pending `−5` (2 adjustments)** ·
**After sync ≈ `35`**. Pending text uses the "Not confirmed" style from the customers screen. A user's requested
quantity is stored and sent verbatim; if the server cannot apply it, it is **refused with an explanation**, never
reduced to fit.

Acknowledgement (`server-wins` collections): the push `result` always replaces the row's server fields, **even when
more ops for the same batch are still queued** (it is the server's truth after that op). Pull replaces rows likewise.
An echo of our own result is idempotent.

Provisional batch: shown immediately; on acknowledgement it is re-keyed to `canonicalId` and merged with the pulled
row if one with that id exists. Rows are grouped for display by `(productId, batchNumber)` (server row preferred);
the form reuses an existing provisional id for the same natural key instead of minting a second.

## 8. Sync dependencies and ordering

1. **Same-batch ordering:** all ops sharing `clientId` are serialised by the F5 planner (oldest first, one at a time).
2. **Same natural key across ids:** the client sets `dependsOn` = every unconfirmed earlier `stock.adjust` for the same
   `(branchId, productId, batchNumber)`, so two provisional ids for one batch still go out strictly in order.
3. **Rejection blocks successors:** if an adjustment is rejected, every later adjustment that depends on it becomes
   `blocked` (existing planner rule), **stays on the device**, and the Sync Center shows why (the rejection's
   `message`/`details`) and which ops wait behind it. Nothing proceeds silently. The user may edit the rejected op's
   quantity, retry it, or discard it (explicit confirm); only then do successors continue.
4. **Offline then blocked-by-network:** a network/5xx failure retries the same op with backoff; successors wait.
5. **Pull runs after push** each pass (existing); pulls never modify op ordering or content.
6. **Never converted:** an `add` is never merged with, or turned into, a `subtract`/`set` by the client or server.

## 9. Pull/Push interplay with permissions at the device

The cached permission list only decides what the UI offers. If the server later refuses (`403 forbidden` on push or
pull) the op/collection is kept, shown with the reason, and nothing is deleted.

## 10. Backend additive work (approved; to be done in `/Users/mac-16/Desktop/Medicore`, branch `creating_PWA`)

New code only, plus **one backward-compatible optional parameter**:
1. `apps/api/src/modules/sync/` (new): `SyncModule`, `SyncController` (`POST /sync/ops`, `GET /sync/pull/:collection`),
   an op-type registry (`stock.adjust` first; `customer.*` handlers added when the customers side is wired), pull
   queries (keyset + settle lag + tombstones), field-visibility filter, `sync_ops` schema.
2. `sync_ops` collection: `{ tenantId, opId, userId, branchId, bodyHash, verdict, createdAt }`, unique
   `(tenantId, opId)`; TTL/retention ≥ 30 days.
3. `BatchesService.applyAdjustment(..., dto, options?)`: new **optional** `options` (`session`, `batchId`,
   `movementId`, `onCommit(session, batch)`). With no options it behaves **exactly as today** (own session/transaction,
   server-chosen ids). Existing controller and tests are unchanged. The handler reuses it; no stock logic is copied.
4. Indexes: `{tenantId, branchId, updatedAt, _id}` on `products` and `batches` (additive, background).
5. Permission checks via the existing `PermissionResolverService`. No new permission keys unless §13 U1 chooses one.
6. **Not touched:** existing controllers, DTOs and responses, other modules, shared-types contracts used by web/desktop/mobile.
   Pull/push payload types live in the new module.
7. Backend tests added (jest + mongodb-memory-server, existing helpers): see §11 B1–B12. The existing batches/inventory
   specs and e2e suites must pass unchanged.

## 11. Acceptance tests

**Contract server (PWA, executable spec; the real backend must pass the same cases)** — C1–C14
- C1 offline add/subtract queue, then sync in order; confirmed and pending shown separately throughout.
- C2 duplicate retry (lost response after commit) applies once; `duplicate` returned.
- C3 insufficient stock refused with `details`; the quantity the user entered is unchanged locally.
- C4 rejection blocks later adjustments on the same batch (and on the same natural key via another id); they stay
  pending/blocked and unsent; fixing/discarding releases them in order.
- C5 two devices subtract concurrently: exactly one is refused when stock covers only one; no negative stock.
- C6 id mapping: client-proposed batch id vs existing server batch → `canonicalId` differs → local row and queued ops
  re-keyed; no duplicates left.
- C7 `set` through the sync endpoint refused (`offline_set_not_allowed`).
- C8 permissions: no `inventory:adjust` → `forbidden`; op kept; no cost fields in any response without permission.
- C9 `hiddenFields` change (permission revoked) strips cost fields from local rows and forces a re-snapshot; permission
  granted later delivers values.
- C10 interrupted sync mid-queue (crash between ack and next send; kill during inflight) → restart recovery, no loss,
  no double apply.
- C11 reference snapshots upsert/sweep correctly; products 7-day re-snapshot drops the cursor but keeps rows.
- C12 tenant/branch isolation across accounts and branch scopes.
- C13 online recount: blocked while pending ops exist; applies and replaces the confirmed value.
- C14 quantity fidelity: decimals and large values sent/stored exactly; no rounding or clamping anywhere.

**PWA unit/UI** — U1–U8: projection formulas (add/subtract/rejected excluded/provisional/negative warning), display
separation, adjust form validation and permission gating, Sync Center explanation of rejected/blocked adjustments,
products list/search/low-stock/near-expiry, absent cost field renders "—".

**Backend (Medicore)** — B1–B12: idempotent replay (same user/hash), `opid_reuse` (hash/user), rejected verdict
replay, atomicity (forced failure after batch write rolls back batch+movement+`sync_ops`), concurrent duplicate opId,
insufficient stock under concurrency, expiry mismatch, subtract-on-missing, branch pinning and tenant isolation,
permission refusal, cost-field filtering on pull/result/replay, `set` refusal on sync + unchanged REST behaviour,
pull keyset/settle-lag/tombstones/reference snapshots, existing suites unchanged.

## 12. Non-negotiables checklist (from the review)

Preserve adjustment rules + transaction ✔ §5.1/5.2 · idempotency ✔ §5.2 · same-batch ordering ✔ §8 · rejection
explained + blocks dependents ✔ §5.3/§8 · never silently change quantity ✔ §7 · pending visibly separate ✔ §7 ·
server validates tenant/branch/user/permission/product/batch/stock ✔ §5.1 · unrelated modules and client contracts
untouched ✔ §10.6 · tests for the nine named areas ✔ §11.

## 13. Remaining unresolved decisions (need your answer before code)

- **U1. Which permission lets a user receive cost fields in sync?** Recommended: **admin OR `products:edit_prices` OR
  `sales:view_prices`** (all exist; "nobody by default" for the latter). Alternative: add a new dedicated
  `products:view_cost` permission (cleanest, but needs seeding and role-editor changes, and an admin must grant it
  before anyone sees cost on the device).
- **U2. Existing REST cost exposure** (`GET /products` `cp`, batch `purchasePrice`): leave unchanged in F8 because the
  web app uses it (recommended) and track as a separate security fix with its own client check — or gate it now,
  accepting the risk of breaking web/desktop/Android screens.
- **U3. Selling prices** (`tp`, `rp`, `sellingPrice`) are not gated in F8, since you named only cost and purchase
  price. F9 (offline sales) will need `tp` on the device; confirm this stays ungated, or name the rule.
- **U4. Backend working method:** may I commit F8 backend work on the existing `creating_PWA` branch in the Medicore
  repo (working tree is currently clean) and run its jest/e2e suites locally with `mongodb-memory-server`? I will not
  push or deploy.
