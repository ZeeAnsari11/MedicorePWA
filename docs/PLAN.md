# Medicore PWA — revised plan (supersedes the F5–F8 contract docs)

**Goal:** the existing Medicore web app (`/Users/mac-16/Desktop/Medicore/apps/web`) as a mobile-first PWA, using the
**existing NestJS API and MongoDB unchanged in behaviour**, plus offline use. Same screens, fields, validations,
calculations, permissions. No redesigned workflows, no parallel business logic.

## 1. How offline works (kept deliberately simple)

1. **Reads = the existing GET endpoints, cached.** Every screen calls the same endpoint the web app calls
   (same query params, same `X-Branch-Id` rule: sent on non-POST for admins unless "all"; never on POST). The response is
   stored in IndexedDB (per tenant+user database, per branch scope) and shown when offline, with "Last updated …".
   Lists are warmed in the background after sign-in so the offline-capable screens have data.
2. **Writes = the existing POST/PATCH/DELETE endpoints, queued when offline.** The PWA sends exactly the web app's
   request. If the device is offline (or the request outcome is unknown), the request is stored in the outbox and
   replayed in order when connectivity returns. The F5 engine (ordering, retry/backoff, restart recovery, single
   flight, never-lose, Sync Center) is reused as is; its transport simply replays the stored REST request.
3. **Duplicates are prevented on the server with the pattern the API already uses for cash receipts** (`batchId`,
   unique index, "return the existing document"): each replayable create gets an optional `clientOpId` (additive DTO
   field + partial unique index + early-return). Naturally idempotent calls (PATCH to a target value, `set`) need
   nothing. **Creates without it are online-only.**
4. **Pending vs confirmed is always visible:** queued items appear in lists with a "Pending" badge, never mixed into
   server totals; after sync the server's document (real invoice number etc.) replaces the placeholder. Rejections are
   shown with the server's own message in the Sync Center and block dependent queued items until resolved.
5. **Everything computed (totals, FEFO, numbering, ledger, balances) stays on the server.** Offline screens may show an
   *estimate* using the web app's own formulas (read from its code), labelled as an estimate until synced.
6. **Auth:** same login (`organization` on 409), `/auth/me` permissions, bearer token (1-day, no refresh endpoint). Existing
   F4 behaviour kept (resume offline with PIN/limited mode, re-sign-in to upload). L2 encryption stays dormant.

## 2. Offline-supported operations (everything else is online-only, shown disabled offline with a reason)

Customers create/edit/delete · Sales create (incl. order-booker pending orders) · Sale/purchase record payment ·
Cash receipt / cash payment sheet (already idempotent by `batchId`) · Purchases create · Stock adjustments `add`/`subtract`
(`set` online-only) · Expenses · Accounting payments. Returns, voids, invoice edits, process-orders confirm/reject,
journal entries, administration, platform: online-only.

## 3. Build order (web nav order; each module = screens + forms + validations + calcs + permission gates + tests)

0. **Foundation** (done: auth, shell, nav gating, DB, outbox engine, Sync Center). *New:* read cache, write queue,
   REST replay transport, branch selector, responsive list/card + dialog components, PDF/blob opening for PWA.
1. **Customers** + Cities & Territories (first slice; also proves the whole offline path end to end).
2. Manufacturers, Vendors, Vendor-products, Products (+ barcode labels), Categories, Branches.
3. Sales: list, detail (payment, reassign booker, PDF), new/edit form, returns, process-orders, supply reports.
4. Purchases: list, detail, new/edit (batch-move + price-decrease rules), returns.
5. Inventory + stock adjust, transfers.
6. Cash receipt sheet + transactions.
7. Accounting: payments, expenses (+categories), ledgers, general ledger, journal entries, returns, P&L, balance sheet.
8. Dashboard, SSR.
9. Administration (users, roles, permissions) and Settings. Platform admin (super-admin) last.

## 4. Backend changes (additive only, in `/Users/mac-16/Desktop/Medicore`, not committed/pushed by me)

Optional `clientOpId` on replayable create DTOs + schema field + partial unique index + early return (customers first,
then sales, purchases, expenses, payments, adjustments). No existing field, route, response or rule changes. Existing
web/Android contracts are unaffected (the field is optional). `CLIENT_URL` needs the PWA origin only if the PWA is
served cross-origin (the dev server proxies `/api`, so locally no change).

## 5. Cleanup of earlier work

The custom sync/pull contracts (`sync-*-contract.md`, `f8-*`), the entity-merge/conflict screens and the bespoke
customer/product row model are **superseded**. They stay in the repo, unused, and are removed once the cache + replay path
covers customers (so nothing silently loses coverage).

## 6. Testing

Per module: unit tests for the ported calculations/validations, offline queue/replay/duplicate/reject tests against a
mocked API, UI tests for the screens; backend jest/e2e for each `clientOpId` addition. Final check per module: compare
screens/fields against the web app source and, when you run the stack locally (`pnpm local` in Medicore + `pnpm dev`
here), against the live API.

## 7. Genuine open items (only these need you)

- Cash receipt sheet and some accounting report screens are desktop-style grids; they will be built responsively but may
  need your judgement on mobile layout once visible.
- Whether to commit the Medicore backend changes (I leave them uncommitted until you say).
