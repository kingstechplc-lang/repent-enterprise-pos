# Sync Architecture — Server-to-Server Replication

Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.

This document describes **how a branch laptop keeps a full, working copy of the
business database and syncs it with the cloud hub** — the design, the
guarantees, the failure modes, and the operational rules. For step-by-step
installation instructions see [LOCAL_DEPLOYMENT.md](LOCAL_DEPLOYMENT.md). For
the browser-level offline sales queue (a separate, complementary layer) see
[OFFLINE-SYNC.md](OFFLINE-SYNC.md).

## 1. Topology

```
                        ┌────────────────────────────┐
                        │   CLOUD HUB (Vercel+Neon)  │
                        │   repent-enterprise-pos    │
                        └─────────▲───▲───▲──────────┘
                  push (outbox)  │   │   │  pull (SyncLog cursor)
                        ┌────────┴─┐ └───┼──┐───────────────┐
                        │ Branch A │     │  │ Branch B      │ …
                        │ laptop   │     │  │ laptop        │
                        │ (Tema)   │     │  │ (Kasoa)       │
                        └──────────┘     │  └───────────────┘
                                     Branch C laptop (Tepa)
```

- **Cloud hub** — the production deployment (Vercel + Neon PostgreSQL). It is
  the relay point: every change from every branch passes through it.
- **Branch laptop** — the same Next.js application, `APP_MODE=local`, running
  against a **local PostgreSQL** database (Docker or native install). Each
  branch has its own local configuration (device id, device key, code tag).
- Every installation holds a **full replica** of the business data. Users,
  products, prices, stock, customers — everything is available offline.
- Sync is **asynchronous and continuous while online**: a daemon inside the
  local server process runs a convergence cycle every 20 seconds
  (`SYNC_INTERVAL_MS`).

## 2. Change capture — database triggers, not application hooks

Every replicated table has an `AFTER INSERT/UPDATE/DELETE` trigger
(`repent_sync_capture`) that writes the full row as JSON:

- on the **branch laptop** → `SyncOutbox` (pending upload),
- on the **cloud hub** → `SyncLog` (the change log other devices pull from).

Trigger capture was chosen deliberately over Prisma client extensions or
application-level hooks because it is **atomic with the business write**: a
rolled-back transaction can never leave a phantom change in the outbox, and no
code path can bypass capture (raw SQL, the seeder, future scripts — all
captured). Installation is idempotent (`src/lib/sync/triggers.ts`,
`ensureSyncInfrastructure(role)`): 190 statements, safe to re-run on every boot.

Echo prevention: the applier sets `repent.sync_bypass = on` (transaction-local)
before applying replicated writes, so pulled/pushed rows are never re-captured
— the replication loop cannot feed itself. On the hub, device pushes are
applied with `repent.sync_origin = <deviceId>` so the re-log carries the origin
device, and each device filters out its own entries when pulling.

## 3. What replicates and what doesn't

**63 models replicate** (see `REPLICATED_MODELS` in `src/lib/sync/registry.ts`),
in FK-safe order for bootstrapping: organization, branches, storefronts,
warehouses, locations, users/roles, catalog, prices, suppliers, purchasing,
goods receipts, inventory (batches, movements, balances), registers, sales and
returns, transfers, stocktakes, wholesale, invoices, promotions, bundles,
accounting, expenses, notifications, audit logs, sync conflicts.

**Never replicated:**

| Table | Reason |
|---|---|
| `Session`, `LoginAttempt` | per-installation auth state (logins work offline; the same password hash arrives via `User`) |
| `IdempotencyRecord` | per-device checkout replay cache (true idempotency comes from `Sale.clientRef`, which DOES replicate) |
| `AiConversation`, `AiMessage`, `AiImage` | cloud-only AI provider keys; `AiImage` stores base64 images — far too heavy and of no use offline |
| `SyncOutbox`, `SyncLog`, `SyncState`, `SyncDeferred` | replication machinery |
| `SyncDevice` | the hub's device registry (contains key hashes) |

## 4. Applying changes — last-write-wins with ledger re-derivation

`applyChanges()` (`src/lib/sync/apply.ts`) applies a batch inside one
transaction, **per-change SAVEPOINTs** so one poisoned row (bad FK, malformed
payload) never blocks the rest:

- `UPSERT` → `INSERT INTO "Model" SELECT … FROM jsonb_populate_record(NULL::"Model", $1)`
  `ON CONFLICT ("id") DO UPDATE SET … WHERE EXCLUDED."updatedAt" >= "Model"."updatedAt"`.
  The row-level guard is **last-write-wins on `updatedAt`** — an older change
  replayed late is silently skipped. All replicated models carry `updatedAt`
  (added in this release; backfilled with `DEFAULT CURRENT_TIMESTAMP`).
- `DELETE` → tombstone delete by id; deleting an already-absent row counts as
  skipped (idempotent).

**Ledger-derived columns are re-derived after every batch**, because row-level
LWW alone would clobber concurrent counters:

| Mutable column | Re-derived from |
|---|---|
| `InventoryBalance.quantity` | `SUM(StockMovement.quantity)` per (product, variant, location) |
| `StockBatch.qtyRemaining` | `SUM(StockMovement.quantity)` per batch |
| `LoyaltyAccount.pointsBalance` | `SUM(LoyaltyTransaction.points)` per account |

This works because the schema is event-sourced by construction — every stock
change in the application flows through `applyStockMovement()`, which always
writes the ledger row; loyalty changes always write a `LoyaltyTransaction`.
Two branches that sell or receive stock concurrently converge on the true
quantity, not on "whoever synced last". The re-derivation runs under
`repent.sync_bypass` so derived writes are never re-logged.

Failures become **deferred rows** (`SyncDeferred`) and are retried every cycle
(up to 20 attempts) — this is what heals FK-ordering and circular references
(`Sale ↔ Invoice`) during bootstrap, since pages are fetched per model and a
child can arrive before its parent. Exhausted retries are **dead-lettered**
(visible in Offline & Sync → Server sync, with a one-click retry).

## 5. The sync cycle (branch laptop)

`runCycle()` in `src/lib/sync/engine.ts`, driven by the daemon
(`src/lib/sync/daemon.ts`, started from `src/instrumentation.ts` when
`APP_MODE=local`):

1. **Bootstrap (first run only)** — `handshake` returns the hub's current
   `maxSeq`; the device pages through every replicated model (`bootstrap`
   pages by id, 200 rows at a time) and applies the snapshot, then sets its
   cursor to the handshake `maxSeq`. Changes that committed during the
   snapshot are re-delivered afterwards by the normal cursor pull — the
   overlap is idempotent, so nothing is lost and nothing is skipped.
2. **Push** — up to 100 outbox rows per request (collapsed to the last op per
   record), `POST /api/sync/push`; per-change results come back; applied /
   skipped rows are deleted from the outbox, hub-rejected rows back off
   (attempts counter, dead-letter after 8).
3. **Pull** — `POST /api/sync/pull { cursor }` (200 rows); the hub reads the
   change list and `MAX(seq)` inside one **REPEATABLE READ transaction** so a
   device can never skip a change that commits mid-pull; entries with
   `origin = <self>` are filtered out (no echo of your own pushes).
4. **Retry deferred** — another `applyChanges` round for `SyncDeferred`.

Network failures mark the cycle `OFFLINE` (the till keeps working; nothing is
lost — the outbox is durable database state) and the next cycle retries.
Server-side rejections mark `ERROR` with the message, surfaced in the UI.

## 6. Document numbering — collision-free by construction

`nextCode()` (`src/lib/numbering.ts`) namespaces counters per device: a branch
laptop with `SYNC_CODE_TAG=TMA` mints receipt `RCP-TMA-000042` from counter
`sale#TMA`; the cloud hub keeps the legacy `RCP-000042` from counter `sale`.
Codes are globally unique **by construction** — no sequence coordination, no
renumbering, no unique-violation retries — even when two branches number
documents while offline. The code tag is registered per device on the hub
(unique, 2–6 chars) and shown in the device-creation dialog.

## 7. Security

- Devices authenticate with `x-device-id` + `x-device-key` headers; the hub
  stores only `sha256(key)` and compares in constant time
  (`src/lib/sync/device-auth.ts`). Keys are 48-hex, shown **once** at creation.
- Revoking (deactivate or delete) takes effect on the next request.
- The sync endpoints are the only unauthenticated-by-session API routes; they
  carry their own device auth. `GET /api/sync/status` is public but exposes no
  business data (mode, daemon state, counters) — the login page uses it to
  explain "syncing from HQ" before the first login is possible.
- Device keys never replicate (`SyncDevice` excluded), so a stolen laptop's
  key cannot spread, and the hub's registry stays hub-private.

## 8. Consistency guarantees and honest limits

**Guaranteed:**
- Atomicity — a change exists in the outbox/log iff its transaction committed.
- At-least-once delivery with idempotent applies (LWW skip / tombstone skip);
  duplicates are harmless.
- No lost updates on ledger-backed quantities (stock, batches, loyalty) —
  re-derivation converges from the append-only ledgers.
- Ordering — the hub assigns a monotonic `seq` per apply; devices apply in seq
  order.
- Checkout idempotency survives replication (`Sale.clientRef` is unique and
  replicated; a replayed offline sale can never double-post).

**Deliberate limits (v1):**
- **LWW on genuinely concurrent edits to the same row** (e.g. an admin edits a
  product's price on the hub while a manager edits the same product offline) —
  the later `updatedAt` wins, the earlier edit is silently superseded. For a
  single-owner retail business this is the pragmatic choice; the audit log
  records both writes.
- **Offline deletes of parents with children** can be deferred until the
  children delete arrives (FK restrict) — healed by the deferred retry, never
  silently dropped.
- **Long-offline devices**: the hub's `SyncLog` is retained for at least 90
  days. A device offline longer than the retention window should re-bootstrap
  (delete its local database and let bootstrap re-create it) — see ops notes in
  [LOCAL_DEPLOYMENT.md](LOCAL_DEPLOYMENT.md).
- Clock skew matters for LWW: keep laptops on NTP (default on Windows/macOS).
- Single-organization per hub (matches this deployment).

## 9. Operations runbook (hub)

- **After deploying a replication release** (this one): Administration →
  Offline & Sync → Server sync → *Initialize / repair sync infrastructure*
  (idempotent; also applies the additive schema DDL for the sync tables and
  `updatedAt` columns — verified to produce **zero drift** against
  `prisma db push`).
- **Add a branch**: create the device in the same screen, copy the generated
  `.env` snippet into the laptop.
- **Retire a branch**: deactivate (keeps history, blocks access) or delete the
  device.
- **Growth**: `SyncLog` grows by ~1 row per write. Trim with
  `DELETE FROM "SyncLog" WHERE "createdAt" < now() - interval '90 days'` once
  every device has synced past that point; devices offline beyond the window
  re-bootstrap.
- **Verification**: Offline & Sync → Server sync shows live daemon state on
  branch laptops (pending upload, dead letters, last sync); the hub's device
  table shows each device's last-seen time (throttled to one update/minute).

## 10. Verification performed (2026-11-03, two-node sandbox)

Full two-node simulation — hub (port 3001, `clouddb`) + branch laptop (port
3002, `localdb`, `SYNC_CODE_TAG=TMA`), both against real PostgreSQL 17:

| Scenario | Result |
|---|---|
| Fresh branch bootstrap | 517 rows replicated (users, catalog, stock, accounts); login on the laptop works with cloud-issued credentials |
| Branch sale → hub | `RCP-TMA-000001` (sale + lines + payments + stock movement + journal + counter + audit = 12 changes) applied on the hub; ledgers byte-identical on both nodes |
| Hub product → branch | created on hub, appeared on the laptop ≤ 20 s |
| Tombstone delete | row deleted on hub disappeared on the laptop |
| Hub outage | sale `RCP-TMA-000002` completed offline; status `OFFLINE`, outbox 12 pending; hub restart → auto-push, hub shows both sales, laptop back to `IDLE` with empty outbox |
| Schema DDL | `prisma migrate diff` between a `db push`-built database and an old-schema database + install-endpoint DDL = **empty migration** (zero drift) |

---

*Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.*
