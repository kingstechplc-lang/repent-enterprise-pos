# Repent Enterprise — POS & Retail Management System

A complete, offline-capable Point of Sale and Retail Management System built for **Repent Enterprise**, a multi-branch retailer in Ghana trading in provisions, books and mother & baby products. All money is handled in Ghana Cedis (**GHS**), stored as exact integer minor units (pesewas).

**Developed and Powered by KINGSTECH PLC.**

---

## Who it is for

Repent Enterprise operates a main shop plus a Kasoa branch, a central warehouse, and a wholesale trade counter. The system serves the whole business — cashiers at the till, inventory officers tracking batches and expiry, warehouse staff receiving and dispatching, wholesale reps managing business customers on credit, accountants running double-entry books, and managers overseeing every branch.

## Feature summary

The application ships **30 modules** organised into 10 navigation groups (sidebar entries are permission-gated per user):

| Nav group | Modules | What it covers |
|---|---|---|
| **Overview** | Dashboard | KPIs, sales trends, low stock, today's activity |
| **Sales** | POS Terminal · Sales History · Returns & Exchanges · Registers & Cash-up | Barcode/search selling, split payments, printable 80 mm receipts, parked sales, refunds with approval thresholds, register open/close with expected-cash reconciliation |
| **Inventory** | Products & Categories · Inventory & Stock · Batches & Expiry · Stocktaking · Stock Transfers | Two-level catalogue with book/mother-&-baby attributes, immutable stock ledger, FEFO batch allocation, expiry watchlists, cycle/full counts, inter-branch transfers with approve→dispatch→receive |
| **Warehouse** | Warehouses & Locations · Purchases & Receiving · Suppliers | Stock locations, purchase orders with approval separation, goods receipting (batches, overage guard), supplier ledger & payments |
| **Wholesale** | Wholesale Orders · Wholesale Customers · Price Lists & Breaks | Quote→order→pick→pack→dispatch→deliver→invoice→payment lifecycle, server-side price resolution with quantity breaks, credit limits, FIFO payment allocation |
| **Customers** | Customers · Mother & Baby Journey · Customer Loyalty | Retail CRM with consent management, maternal journey stages (antenatal→toddler) with privacy-gated sensitive fields, loyalty earn/redeem with liability accounting |
| **Marketing** | Promotions & Bundles | Percentage/fixed promotions, category/product scope, bundles with margin checks |
| **Finance** | Expenses · Accounting | Expense submit→approve→pay, chart of accounts, journals with reversal, trial balance, P&L, general ledger |
| **Insights** | Reports & Analytics | Sales summaries, top products/categories/cashiers, payment mix, inventory valuation, expiry & slow-moving reports, CSV export |
| **Administration** | Branches · Staff & Access Control · Notifications · Offline & Sync · Audit Logs · Integrations · Settings | Branch management, users & roles (75 fine-grained permissions, 7 default roles), audit trail, offline queue & sync-conflict review, integration status, org settings |

Everything is **multi-branch aware** (users see only their branch unless org-wide), **double-entry accounted** (every sale, return, receipt, payment and write-off posts a balanced journal), and **offline capable** (cash sales queue in IndexedDB and sync idempotently — see [docs/OFFLINE-SYNC.md](docs/OFFLINE-SYNC.md)).

## Tech stack

- **Next.js 16 (App Router)** + **React 19** + **TypeScript** (strict)
- **Tailwind CSS 4** + **shadcn/ui** component library
- **Prisma 6** with **SQLite** (`db/custom.db`) — 66 models, PostgreSQL-portable schema
- **Zod 4** validation, **Zustand** state, **TanStack Query**, **recharts**, **sonner** toasts
- Custom session auth (Node `crypto` scrypt + DB-backed sessions) — no third-party auth dependency
- PWA: `public/manifest.webmanifest` + service worker (`public/sw.js`) for offline app shell
- Runtime: **Bun** (also works with Node for production hosts)

## Quick start

```bash
bun install                # install dependencies
cp .env.example .env       # set DATABASE_URL (SQLite path or Neon PostgreSQL — see .env.example)
bun run db:push            # create the schema (prisma db push)
bun run db:seed            # seed org, branches, roles, chart of accounts, 24 products with stock
bun run dev                # start on http://localhost:3000
```

On a fresh database the app opens a **first-run setup wizard**; the seed script already creates a fully populated demo organisation (2 branches, central warehouse + 6 locations, 7 roles, 22-account chart of accounts, tax categories, payment methods, registers, 23-category tree, 24 products with real opening stock and a balanced opening journal).

Useful scripts: `bun run lint`, `bun run build` (standalone output), `bun run start`, `bun run db:reset`.

### Demo logins (seeded — change passwords before real use)

| Email | Password | Role / scope |
|---|---|---|
| `admin@repententerprise.com` | `Admin@123` | Super Admin (all branches) |
| `manager@repententerprise.com` | `Manager@123` | Branch Manager — Main Branch |
| `cashier@repententerprise.com` | `Cashier@123` | Cashier — Main Branch |
| `inventory@repententerprise.com` | `Stock@123` | Inventory Officer |
| `warehouse@repententerprise.com` | `Store@123` | Warehouse Manager |
| `wholesale@repententerprise.com` | `Sales@123` | Wholesale Sales Rep |
| `accounts@repententerprise.com` | `Books@123` | Accountant |

## Documentation

| Document | Contents |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | SPA + API design, lib layer, module registry, permissions, transactions, idempotency |
| [docs/DATABASE.md](docs/DATABASE.md) | Schema by domain, money-as-integer convention, stock ledger, accounting design, SQLite→Neon migration path |
| [docs/SECURITY.md](docs/SECURITY.md) | Auth, RBAC, branch isolation, audit trail, maternal-data privacy |
| [docs/OFFLINE-SYNC.md](docs/OFFLINE-SYNC.md) | PWA, IndexedDB queue, idempotent sync, conflict handling |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Running here, Vercel + Neon, general Node hosts |
| [docs/TESTING.md](docs/TESTING.md) | Honest verification approach and the 10 end-to-end scenarios (A–J) |
| [docs/USER-GUIDE.md](docs/USER-GUIDE.md) | Practical guide for Repent Enterprise staff, by role |
| [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md) | Integration adapter boundaries, env var contract, current status |

## Honest environment notes

This build was produced inside a sandboxed preview environment with platform constraints that are disclosed here (and in the linked docs) rather than hidden:

1. **SQLite instead of Neon PostgreSQL.** The platform mandates the Prisma SQLite client. The schema deliberately avoids SQLite-only features and stores all money as integer minor units, so switching to PostgreSQL/Neon is a provider change plus `prisma migrate` — full steps in [docs/DATABASE.md](docs/DATABASE.md).
2. **Single user-visible route.** The platform only exposes `/`, so the entire application is a single-page app (`src/app/page.tsx`) with hash-based views (`/#/pos`, `/#/dashboard`, …); the backend lives under `/api/*`.
3. **No test files.** The platform forbids test-code files, so verification was done via per-module `curl` API tests and agent-browser end-to-end passes — documented honestly in [docs/TESTING.md](docs/TESTING.md).
4. **No external credentials.** Mobile money, card, SMS, WhatsApp and email credentials were not available; integration adapter boundaries report an honest `NOT_CONFIGURED` status and never simulate success — see [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md). Payment methods other than cash are recorded against clearing accounts pending statement reconciliation.

---

*Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.*
