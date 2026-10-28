# Architecture

Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.

This document describes how the system is put together: the single-page-app + API split, the server-side library layer that enforces the invariants, the module registry, and the patterns every feature follows.

## 1. Design constraint → design decision

The deployment platform exposes **one user-visible route (`/`)** and forbids additional pages. The entire application is therefore:

- a **single-page app** rendered by `src/app/page.tsx` → `src/components/app/app-shell.tsx`, with **hash-based view switching** (`/#/pos`, `/#/dashboard`, `/#/inventory`, …), and
- a **REST-style JSON API** under `src/app/api/**` (Next.js route handlers), which the SPA calls with `fetch` (`src/lib/api-client.ts`).

No business logic lives in URL routes; hash fragments are purely a client concern (they survive reloads and work offline).

## 2. Layer diagram

```
┌──────────────────────────────────────────────────────────────────────────┐
│  Browser (PWA)                                                           │
│                                                                          │
│  src/app/page.tsx ── AppShell (src/components/app/app-shell.tsx)         │
│      ├── nav.ts            navigation registry (permission-gated groups) │
│      ├── store.tsx         Zustand store (session, org, branch, view)    │
│      ├── login.tsx         login screen + first-run setup wizard         │
│      ├── shared.tsx        UI kit (DataTable, Money, MoneyInput, …)      │
│      ├── offline.ts        IndexedDB offline queue + sync engine         │
│      └── modules/*.tsx     30 lazily-loaded feature modules              │
│             (POS, inventory, wholesale, accounting, …)                   │
└──────────────────────────────┬───────────────────────────────────────────┘
                               │ JSON envelope {ok:true,data} | {ok:false,error}
                               ▼
┌──────────────────────────────────────────────────────────────────────────┐
│  Next.js API routes (src/app/api/**)                                     │
│  auth · setup · pos · registers · sales · returns · products ·           │
│  categories · inventory · batches · stocktakes · transfers ·             │
│  warehouses · purchases · suppliers · goods-receipts ·                   │
│  wholesale (orders/customers/price-lists/invoices/payments) ·            │
│  customers · journeys · loyalty · promotions · bundles · expenses ·      │
│  accounting · reports · dashboard · branches · users · roles · audit ·   │
│  notifications · settings · integrations · sync/conflicts               │
│                                                                          │
│  Every handler is wrapped by route() from src/lib/api.ts                 │
└──────────────────────────────┬───────────────────────────────────────────┘
                               │
                               ▼
┌──────────────────────────────────────────────────────────────────────────┐
│  Domain library layer (src/lib/*) — the heart of the system              │
│                                                                          │
│  api.ts         route wrapper: auth, permission, zod, safe errors, audit │
│  auth.ts        scrypt hashing, DB sessions, login rate limiting         │
│  permissions.ts 75-permission catalog + 7 default role templates         │
│  inventory.ts   applyStockMovement() — the ONLY way stock ever changes   │
│  accounting.ts  postJournal() — balanced double-entry, reversal support  │
│  numbering.ts   nextCode() — atomic per-org document counters            │
│  pricing.ts     wholesale tiers/qty breaks, promotions, inclusive tax    │
│  money.ts       integer-minor-unit money helpers (pesewas)               │
│  types.ts       shared enums-as-constants, chart-of-account codes (ACC)  │
│  db.ts          singleton PrismaClient                                   │
└──────────────────────────────┬───────────────────────────────────────────┘
                               │
                               ▼
┌──────────────────────────────────────────────────────────────────────────┐
│  Prisma 6 + SQLite (db/custom.db) — 66 models, PostgreSQL-portable       │
│  (see docs/DATABASE.md)                                                  │
└──────────────────────────────────────────────────────────────────────────┘
```

## 3. The lib layer (server-side invariants)

### `api.ts` — the `route()` wrapper
Every API handler is created through `route(opts, fn)`:

```ts
export const GET = route({ permission: 'inventory.view' }, async (ctx) => { ... })
```

The wrapper provides, in order: session resolution (`getSessionUser`), **default-deny permission enforcement** (401 `UNAUTHENTICATED`, 403 `ACCOUNT_DISABLED`, 403 `FORBIDDEN`), JSON body parsing, a typed `ctx` (`user`, `params`, `searchParams`, `body`, `ip`), and safe error handling — `ApiError`s become structured responses, anything else becomes a logged 500 without stack leakage. Helpers exported alongside: `validate()` (zod → 400 `VALIDATION_ERROR` with field paths), `ok()`/`fail()` (the response envelope), `audit()`, `pagination()`/`listResponse()`, and the branch-scoping functions below.

### Branch scoping — `resolveBranchScope()` / `requireBranch()`
`User.branchId = null` means org-wide (super admins, inventory officer, accountant…); a set branch means the user is pinned to it. `resolveBranchScope(user, requestedBranchId)` returns the effective branch filter and throws **403 `BRANCH_FORBIDDEN`** if a pinned user asks for another branch. Every list endpoint applies the resolved branch to its `where` clause — isolation is enforced server-side, not by hiding UI.

### `inventory.ts` — the stock ledger
`applyStockMovement(tx, params)` is the **single source of truth** for stock: inside the caller's DB transaction it validates the resulting balance (400 `INSUFFICIENT_STOCK` unless `allowNegative`), updates `InventoryBalance`, decrements the batch (`StockBatch.qtyRemaining`), writes an **immutable `StockMovement` row** (signed quantity, `balanceAfter`, type, reference, user, reason), and maintains **weighted-average cost** on inbound movements. Movement types: `OPENING, PURCHASE, SALE, RETURN_IN, RETURN_OUT, TRANSFER_OUT, TRANSFER_IN, ADJUSTMENT, WRITE_OFF, DAMAGE, STOCKTAKE, REPLENISH`.

`allocateBatchesFEFO()` allocates outbound stock **First-Expiry-First-Out**, skipping expired batches (those must be written off) and falling back to untracked stock. `refreshBatchStatuses()` auto-marks past-expiry `ACTIVE` batches as `EXPIRED`.

### `accounting.ts` — double-entry engine
`postJournal(tx, params)` is the only way money events reach the ledger: it resolves account codes via the chart of accounts, rounds to integer minor units, **rejects unbalanced entries** (`JOURNAL_UNBALANCED`), and creates a `JournalEntry` + `JournalLine`s with a `refType`/`refId` pointer back to the business document. Entries are immutable — corrections go through `reverseJournal()`, which posts an inverse entry and marks the original `REVERSED`. Domain helpers keep treatment consistent: `postSaleJournal`, `postReturnJournal`, `postGoodsReceiptJournal`, `postSupplierPaymentJournal`, `postExpensePaidJournal`, `postCustomerPaymentJournal`, `postInvoiceJournal`, `postLoyaltyEarnJournal`.

### `numbering.ts` — atomic counters
`nextCode(tx, orgId, key, prefix)` upserts a `Counter` row with `value: { increment: 1 }` inside the caller's transaction, producing gap-free-per-transaction codes: `RCP-000001` (receipts), `RET-`, `PO-`, `GR-`, `TRF-`, `CNT-`, `WSO-`, `INV-`, `CN-`, plus `ADJ-`/`WOF-` for adjustments/write-offs.

### `pricing.ts` — server-authoritative prices
`resolveWholesaleUnitPrice()` picks the best price-list rule (highest `minQty ≤ quantity`, falling back to product wholesale/retail price); `getActivePromotions()` + `bestLineDiscount()` apply window/branch/scope-aware promotions; `taxPortionInclusive()` extracts the tax portion of tax-inclusive amounts. **The client never dictates prices** — checkout re-resolves everything server-side.

### `money.ts` — integer money
All amounts are `Int` minor units (`12500` = GH₵ 125.00). `formatMoney`, `parseMoney`, `toMinor`/`toMajor`, `pctOf` (basis points) — no floating-point money anywhere.

### `auth.ts`
scrypt password hashing (16-byte salt, 64-byte key, `timingSafeEqual` verification), opaque 32-byte session tokens stored **SHA-256-hashed** in the `Session` table, httpOnly cookie (`re_session`, 12 h, `secure` in production), and login rate limiting via `LoginAttempt` (5 failures per email/IP within 15 minutes → locked). Details in [SECURITY.md](SECURITY.md).

## 4. Frontend: module registry pattern

- `src/components/app/nav.ts` — the **navigation registry**: 10 groups × 30 items, each with `key`, `label`, `icon` and the `permission` required to see it.
- `src/components/app/app-shell.tsx` — maps module keys to `React.lazy(() => import('@/components/modules/<name>'))` and renders the active one; the sidebar filters groups by `can(user, permission)`; if the active hash-view is not permitted, the shell falls back to the first permitted view.
- `src/components/app/store.tsx` — Zustand store: boot/session, organisation, branches, active branch, current view (`#/…`), online status.
- `src/components/app/shared.tsx` — shared UI kit (`DataTable`, `PaginationBar`, `Money`, `MoneyInput`, `StatCard`, `FormDialog`, `ConfirmDialog`, `useList` …) used by all modules so behaviour and look stay consistent.
- Each module in `src/components/modules/*.tsx` is self-contained: it fetches via `src/lib/api-client.ts` (`apiGet`/`apiPost`/…), renders with the shared kit, and gates its action buttons by permission.

Adding a feature means: registry entry in `nav.ts`, module file, API routes wrapped in `route()` — nothing else changes.

## 5. Cross-cutting patterns

- **Response envelope** — `{ ok: true, data }` or `{ ok: false, error: { code, message, details? } }`; error codes are stable strings (`FORBIDDEN`, `BRANCH_FORBIDDEN`, `INSUFFICIENT_STOCK`, `VALIDATION_ERROR`, `QTY_EXCEEDED`, `APPROVAL_REQUIRED`, `SETUP_LOCKED`, `JOURNAL_UNBALANCED`, `ALREADY_REVERSED`, `DUPLICATE`, …) that the UI maps to human messages.
- **Transactions** — every multi-step mutation runs in a single `db.$transaction`: POS checkout (sale + lines + payments + stock movements + journal + register totals + loyalty), returns (return + restock/damage movements + journal + loyalty reversal + register adjustment), goods receipting (batches + stock + journal + PO roll-forward), stocktake approval (variance movements), register close, etc. Partial writes are not possible.
- **Idempotency** — POS checkout accepts a client-generated `clientRef` (UUID). If a sale with that `clientRef` already exists the server returns the original sale with `replayed: true` instead of creating a duplicate — this is what makes offline retries safe. Offline oversells (stock moved at another branch while the device was offline) are accepted with negative stock *and* recorded as `SyncConflict` rows for review — never silently dropped.
- **Approval separation** — PO creators cannot approve their own POs (unless super admin); refunds over GH₵ 200 require `sales.refund.approve`; stocktake variances, transfers and wholesale orders have their own approve steps.
- **Audit trail** — mutations call `audit()` from `api.ts`, writing actor, action, entity, branch and JSON meta (e.g. `register.closed` with expected/counted/variance) to `AuditLog`.

## 6. PWA / offline

The shell registers `/sw.js` (app shell + static assets cached; `/api/*` never cached), and the POS queues cash sales into IndexedDB (`src/components/app/offline.ts`) for idempotent replay. Full design in [OFFLINE-SYNC.md](OFFLINE-SYNC.md).

## 7. First-run setup

`/api/setup/status` reports whether any user exists; if not, the login screen shows a **setup wizard** (`/api/setup/wizard`) that creates the organisation, first branch + location + register, the 7 default roles, the super-admin account, the chart of accounts, tax categories, payment methods and default settings in one transaction. The endpoint hard-locks (`SETUP_LOCKED`) once a user exists. The seed script (`prisma/seed.ts`) creates the same structure plus rich demo data for development.

---

*Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.*
