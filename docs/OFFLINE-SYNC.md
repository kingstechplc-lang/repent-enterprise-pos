# Offline & Sync

Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.

Repent Enterprise tills must keep selling when the internet drops. The offline design follows one principle: **the till keeps working, but nothing is ever silently invented, duplicated or dropped.**

Offline capability ships in two independent layers:

- **Layer 1 — browser offline queue (this document).** The PWA shell and the
  IndexedDB sales queue inside the cashier's browser. It protects a till when
  the *browser* cannot reach *its server*.
- **Layer 2 — server-to-server replication (branch laptops).** The whole
  application running locally in the branch, replicating its database with
  the cloud hub — see the section at the end of this document.

## 1. PWA shell

- **Manifest** (`public/manifest.webmanifest`): standalone display, theme `#059669`, icons 192/512 + maskable, app shortcuts to `/#/pos` and `/#/dashboard`.
- **Service worker** (`public/sw.js`, registered by the app shell):
  - **App shell + static assets cached** — `/` (HTML) is cached at install; `/_next/static/*`, `/icons/*` and the manifest are served cache-first.
  - **Navigations are network-first** with fallback to the cached shell, so hot updates arrive when online and the app still boots offline.
  - **`/api/*` is NEVER served from cache.** Business data must be authoritative; a stale stock level or price from a proxy cache would be worse than being offline.
- Browsers only register service workers in secure contexts (HTTPS or localhost).

## 2. IndexedDB offline queue (`src/components/app/offline.ts`)

Database `re-pos-offline` with two stores: `queue` (offline sales) and `meta`. Each queued item is:

```ts
{ id, createdAt, state, attempts, nextAttemptAt?, lastError?, payload, serverResult? }
```

Queue states:

| State | Meaning |
|---|---|
| `LOCAL_DRAFT` | Saved but not yet marked for sending |
| `PENDING_SYNC` | Waiting to be POSTed (possibly backing off) |
| `SYNCING` | Request in flight |
| `SYNCHRONIZED` | Accepted by the server (receipt kept locally) |
| `CONFLICT` | Needs manual review (see §5) |
| `REJECTED` | Hard-rejected by the server (validation/permission/price) — needs correction |

The queue **survives reloads** (IndexedDB, not memory), dispatches a `re-offline-queue-changed` event on every mutation, and is **cleared of synchronized/rejected items on logout** so the next user on the shared till starts clean.

## 3. Offline cash-sale flow (POS)

1. The POS detects it is offline (header shows the connection state; `navigator.onLine`).
2. Only **cash sales may be completed offline** — card/mobile-money/bank payments require online verification, and the POS blocks them with an explicit message ("Only cash payments are allowed while offline"). This mirrors the seeded org setting `offline: { allowOfflineCashSales: true, blockNonCashOffline: true, maxOfflineSaleValueMinor: 500000 }` (cash sales up to GH₵ 5,000 while offline).
3. On checkout, the client generates a **`clientRef` UUID**, builds the normal checkout payload, and calls `enqueueSale(payload)` instead of the API. The cashier sees "Sale queued offline — it will sync automatically when connection returns."
4. When connectivity returns (the `online` event fires, or the 30-second periodic retry), `syncQueue()` POSTs each pending sale to **`/api/pos/checkout?offline=1`** with exponential backoff + jitter (2 s → 4 s → 8 s … capped at 60 s per item).
5. The server processes the sale exactly as an online one (server-side pricing, tax, FEFO batch deduction, journal, register totals) with one difference: stock may go **negative** rather than rejecting the sale (see §5).
6. Hard rejections — `VALIDATION_ERROR`, `FORBIDDEN`, `UNAUTHENTICATED`, `BRANCH_FORBIDDEN`, `ACCOUNT_DISABLED`, `PAYMENT_MISMATCH`, `PRODUCT_INVALID`, `METHOD_INVALID` — are marked `REJECTED` (they will never succeed by retrying); anything else (network, 5xx) stays `PENDING_SYNC` and retries.

## 4. Idempotent checkout (`clientRef`)

Every checkout payload carries a client-generated `clientRef`. The server checks `Sale.clientRef` (unique) first: if a sale with that reference already exists it returns the **original** sale with `replayed: true` — no second sale, no second stock deduction, no second journal entry. This is what makes the whole pipeline safe: a flaky connection may deliver the request twice, the browser may retry, the cashier may double-click — the result is still exactly one sale. (Verified by replaying a completed checkout and receiving `replayed: true` with a single sale row — [TESTING.md](TESTING.md), scenario F.)

## 5. Conflict handling (offline oversell)

Local stock counts on one device are **not proof of availability** — another branch may have sold the same stock while this device was offline. Policy:

- Online checkouts with insufficient stock are rejected (`INSUFFICIENT_STOCK`).
- Offline checkouts (`?offline=1`) **allow the balance to go negative** so the physical sale that already happened is recorded, **and** every shortage is written to the `SyncConflict` table (client ref, reason, the full payload verbatim, user, branch).
- Conflicts are **never auto-retried or auto-resolved**. They surface for review.

The **Offline & Sync module** (Administration → Offline & Sync, permission `pos.access`; conflict review needs `sync.manage`) shows:

1. a plain-language policy panel;
2. the **device queue summary** (pending / syncing / synced / rejected counts) and the full queue table for *this device* — with per-item manual **Retry** and **Acknowledge** actions;
3. the **server-side conflict register** (paginated, pending count) with each conflict's payload, and a **Resolve** action requiring a resolution note (≥ 5 characters). Resolving records who resolved it, when and how (e.g. "stock corrected via adjustment; sale stands") and writes a `sync.conflict_resolved` audit entry — the queued sale is **not** silently re-keyed.

## 6. What offline does *not* do (honest limits)

These limits apply to **Layer 1** (the browser queue). They are deliberately revisited per item for Layer 2 local deployments, where many of them disappear.

- Only cash sales queue offline — by design, since card/MoMo need online verification and no payment gateway is configured in this deployment. *(On a Layer 2 local install this limit does not apply: the browser can always reach its local server, so non-cash payments record exactly as they do at head office.)*
- Product/pricing catalogues are loaded when online; the offline till sells from its last bootstrap, and the server re-prices every line at sync time. *(A Layer 2 local install holds the full replicated catalogue in its own database — as fresh as the last sync cycle, typically 20 seconds.)*
- The queue is per-device (per browser profile). A shared till shares one queue; logout clears finished items.
- Offline sales print a receipt AT THE TILL immediately (Task 67) with a temporary `OFFLINE-` code; the official `RCP-` code is assigned when the sale syncs and the receipt is re-printable from Sales History with the same date and time.
- **The time on an offline receipt is the TRUE sale time, never the sync time (Task 67).** The till stamps every checkout with `soldAt` — the instant the cashier completes the sale — and the server records it as the sale's permanent `createdAt` (guarded: garbage, a clock > 5 min ahead, or a timestamp older than 45 days falls back to server time). Receipts, Sales History, reports and dashboards all read that one timestamp. Sales queued before Task 67 inherit the queue's enqueue time, which is also the sale moment.

## 6b. Offline reads — Sales History without a server (Task 67)

The offline queue always covered WRITES. Task 67 added the read path for the receipt register:

- Every successful list fetch (any module using the shared `useList` hook) is snapshotted into IndexedDB per exact query; when the server is unreachable the last snapshot is served with its age on an honest amber banner — "Offline — showing sales as cached …" — instead of an empty table.
- Sales completed offline on this till sit at the TOP of the register with an "Offline — pending sync" badge and their true sale time; opening one renders the full local receipt captured at the till (printable, with a Sync now action). Synced sales move under the official `RCP-` code automatically when the queue drains.
- Sale receipts opened online are snapshotted (60 most recent) — offline, they open and print with an "as last seen" marker.
- All read-path snapshots are user-scoped and wiped at sign-out together with the synced queue items and the POS catalog snapshot (PENDING sales always survive — a till never discards a sale waiting to sync).

## 7. Layer 2 — server-to-server replication (branch laptops)

A branch can run the **entire application locally** (`APP_MODE=local`) on a
laptop with its own PostgreSQL database, replicating with the cloud hub
(https://repent-enterprise-pos.vercel.app): users, products, stock, customers,
accounts — the whole database — are available with no internet at all, and a
daemon inside the local server pushes/pulls changes every 20 seconds while
online. The design, guarantees and failure modes are documented in
[SYNC_ARCHITECTURE.md](SYNC_ARCHITECTURE.md); installation is step-by-step in
[LOCAL_DEPLOYMENT.md](LOCAL_DEPLOYMENT.md).

On such local installs the Layer 1 browser queue rarely matters: the till's
browser can always reach its local server (it is on the shop LAN even during
an internet outage), so sales post normally and receipts print at once. The
queue still earns its keep as a last line of defence — it guards against the
laptop crashing or rebooting mid-sale while a checkout request is in flight,
and preserves the queued sale for automatic replay afterwards.

---

*Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.*
