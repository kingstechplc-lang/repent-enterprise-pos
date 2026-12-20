# Database

Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.

The data layer is **Prisma 6** over **PostgreSQL (Neon)** (datasource `env("DATABASE_URL")` pooled + `env("DIRECT_URL")` direct), with **66 models** in `prisma/schema.prisma`. The system was originally built on SQLite and migrated to PostgreSQL without model changes — see the migration record in §7.

## 1. Binding conventions (stated in the schema header)

| Convention | Detail |
|---|---|
| **Money** | `Int` **minor units** (pesewas; 1 GHS = 100). `12500` = GH₵ 125.00. Never floating point. Helpers in `src/lib/money.ts`. |
| **Quantities** | `Int` units. Weight/size variants are distinct SKUs (a 5 kg and a 25 kg rice bag are separate products). |
| **Enums** | Plain `String` columns validated at the application layer (`src/lib/types.ts` constants + zod). SQLite has no native enums; strings port to PostgreSQL unchanged. |
| **Dates** | `DateTime` stored UTC, displayed in the org timezone (default `Africa/Accra`). |
| **IDs** | `cuid()` server-side; offline sales additionally carry a client UUID in `Sale.clientRef` (unique) for idempotency. |

## 2. Models by domain group

| Group | Models |
|---|---|
| **Organization & settings** | `Organization`, `Branch`, `Counter`, `Setting` |
| **Access & audit** | `User`, `Role`, `RolePermission`, `Session`, `LoginAttempt`, `AuditLog`, `IdempotencyRecord`, `SyncConflict`, `Notification` |
| **Products & pricing** | `Category` (two-level tree), `TaxCategory`, `Product`, `ProductVariant`, `PriceList`, `PriceRule`, `Promotion`, `Bundle`, `BundleComponent`, `PaymentMethod` |
| **Inventory** | `Warehouse`, `StockLocation`, `InventoryBalance`, `StockMovement`, `StockBatch`, `StockTransfer`, `StockTransferLine`, `Stocktake`, `StocktakeLine` |
| **Purchasing** | `Supplier`, `PurchaseOrder`, `PurchaseOrderLine`, `GoodsReceipt`, `GoodsReceiptLine`, `SupplierPayment` |
| **Sales & registers** | `Register`, `RegisterSession`, `CashMovement`, `ParkedSale`, `Sale`, `SaleLine`, `SalePayment`, `SaleReturn`, `SaleReturnLine`, `CreditNote` |
| **Customers** | `Customer`, `CustomerGroup`, `CustomerConsent`, `CustomerJourney`, `CustomerJourneyEvent`, `LoyaltyAccount`, `LoyaltyTransaction` |
| **Wholesale** | `WholesaleOrder`, `WholesaleOrderLine`, `WholesaleOrderEvent`, `Invoice`, `CustomerPayment`, `CustomerPaymentAllocation` |
| **Finance** | `Account` (chart of accounts), `JournalEntry`, `JournalLine`, `ExpenseCategory`, `Expense` |

Organisation-wide multi-tenancy: every business model carries `orgId` with cascade delete from `Organization`.

## 3. Money as integer minor units

Every monetary column (`Sale.total`, `SaleLine.lineTotal`, `Invoice.total`, `Expense.amount`, `RegisterSession.openingFloat`, `Product.costPrice/retailPrice/wholesalePrice`, journal `debit`/`credit`, …) is an `Int` in pesewas. Benefits: exact arithmetic (no float drift on splits, taxes or partial refunds), trivially portable between database engines, and consistent with the integer-basis-point percentages used for tax/promotions (`pctOf(amount, bp)`). The UI converts once at the edges (`MoneyInput` on the way in, `formatMoney` on the way out).

## 4. Stock ledger design

Stock is an **event-sourced ledger with a materialised balance**:

- `InventoryBalance` — one row per *(product, variant, stock location)* holding the current `quantity` (+ `reserved` for future use). This is the fast-read balance.
- `StockMovement` — the **immutable ledger**. Every stock change in the system writes exactly one row via `applyStockMovement()` (`src/lib/inventory.ts`): signed `quantity`, `balanceAfter` snapshot, `type` (`OPENING/PURCHASE/SALE/RETURN_IN/RETURN_OUT/TRANSFER_OUT/TRANSFER_IN/ADJUSTMENT/WRITE_OFF/DAMAGE/STOCKTAKE/REPLENISH`), `refType`/`refId` back-pointer to the business document, `userId` and `reason`. Rows are never updated or deleted; the movement history *is* the audit of stock.
- `StockBatch` — batch/lot tracking (`batchNumber`, `expiryDate`, `qtyRemaining`, `status` `ACTIVE/QUARANTINED/EXPIRED/WRITE_OFF`). Outbound sales allocate **FEFO** (earliest expiry first, expired batches excluded); `refreshBatchStatuses()` auto-marks past-expiry batches `EXPIRED` so they cannot be sold and must be written off.

Balances can therefore be re-derived from the ledger at any time, and every movement is attributable to a user and a document.

## 5. Accounting design

Double-entry, **balanced by construction**:

- `Account` — the chart of accounts (22 seeded accounts): assets `1000` Cash, `1010` Bank, `1020` MoMo Clearing, `1030` Card Clearing, `1050` Loyalty Liability, `1100` Inventory, `1200` AR; liabilities `2000` AP, `2100` Tax Payable; `3000` Equity; revenue `4000`/`4100` (returns contra); expenses `5000` COGS, `5100` Write-offs, `6000–6900` operating expenses, `6950` Loyalty Expense.
- `JournalEntry` — one row per financial event (`memo`, `source` `SYSTEM/MANUAL/REVERSAL`, `refType`/`refId` to the originating document, `status` `POSTED/REVERSED`, `reversedByEntryId`).
- `JournalLine` — per-account `debit`/`credit` lines. `postJournal()` (`src/lib/accounting.ts`) **rejects any entry whose debits ≠ credits** (`JOURNAL_UNBALANCED`).

Rules: entries are **immutable — no deletes, corrections only via reversal** (`reverseJournal()` posts the inverse and marks the original `REVERSED`); each business event posts through a dedicated helper (sale, return, goods receipt, supplier payment, expense payment, customer payment, invoice, loyalty earn) so the accounting treatment is uniform. The trial-balance report recomputes totals live and asserts `balanced: true`.

## 6. Document numbering counters

`Counter` (unique per `orgId + key`) holds the last sequence value; `nextCode()` increments it **atomically** (single upsert) inside the caller's transaction and returns the formatted code. Codes in use: `RCP-000001` receipts, `RET-` returns, `PO-` purchase orders, `GR-` goods receipts, `TRF-` transfers, `CNT-` stocktakes, `WSO-` wholesale orders, `INV-` invoices, `CN-` credit notes, plus `ADJ-`/`WOF-` used as movement references for adjustments and write-offs.

## 7. SQLite → PostgreSQL (Neon) migration — COMPLETED

The system was originally built on SQLite (sandbox constraint) and **has been migrated to Neon PostgreSQL** (`ep-fragrant-heart-b5mwvnpu`, database `neondb`). The migration was a configuration change, not a rewrite — money was always integer, enums were always strings, and all timestamps were `DateTime`:

1. **Provider switched** in `prisma/schema.prisma`:
   ```prisma
   datasource db {
     provider  = "postgresql"
     url       = env("DATABASE_URL")        // Neon POOLED connection string (-pooler) + pgbouncer=true
     directUrl = env("DIRECT_URL")         // Neon DIRECT connection string
   }
   ```
2. **URLs** — see `.env.example`: `DATABASE_URL` = pooled endpoint (runtime, serverless-safe); `DIRECT_URL` = direct endpoint (migrations, local dev).
3. **Schema created** with `prisma db push` against the direct endpoint, then seeded with `prisma/seed.ts`.
4. **SQL-dialect fixes applied and verified** (SQLite → PostgreSQL differences found in raw queries):
   - unquoted identifiers fold to lowercase in PostgreSQL — raw SQL now quotes table/alias names (`FROM "Product"`);
   - SQLite `date(x/1000, 'unixepoch')` replaced with `to_char(created_at, 'YYYY-MM-DD')`;
   - PostgreSQL does not allow `GROUP BY <select-alias>` — replaced with ordinal `GROUP BY 1`;
   - `boolean = 1` comparisons replaced with `= TRUE`;
   - Prisma `contains` filters gained `mode: 'insensitive'` everywhere (47 call sites) to preserve SQLite-like case-insensitive search.
5. **Serverless connection hygiene (Vercel + Neon)**: the pooled URL is used at runtime (with `pgbouncer=true`), `DIRECT_URL` is for migrations, and `src/lib/db.ts` caches one `PrismaClient` per process — the correct pattern for serverless functions.

The migration was verified end-to-end against the live database: authentication, all module list endpoints, the POS sale write path (receipt + FEFO stock ledger + balanced journal + register session totals), idempotent checkout replay, case-insensitive search in both directions, and the reports engine.

---

*Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.*
