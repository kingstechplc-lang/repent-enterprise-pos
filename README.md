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
| **Sales** | POS Terminal · Sales History · Returns & Exchanges · Registers & Cash-up | Barcode/search selling (scanner-ready), split payments, thermal receipts (browser, USB or network printer), parked sales, refunds with approval thresholds, register open/close with expected-cash reconciliation |
| **Inventory** | Products & Categories · Inventory & Stock · Batches & Expiry · Stocktaking · Stock Transfers | Two-level catalogue with book/mother-&-baby attributes, immutable stock ledger, FEFO batch allocation, expiry watchlists, cycle/full counts, inter-branch transfers with approve→dispatch→receive |
| **Warehouse** | Warehouses & Locations · Purchases & Receiving · Suppliers | Stock locations, purchase orders with approval separation, goods receipting (batches, overage guard), supplier ledger & payments |
| **Wholesale** | Wholesale Orders · Wholesale Customers · Price Lists & Breaks | Quote→order→pick→pack→dispatch→deliver→invoice→payment lifecycle, server-side price resolution with quantity breaks, credit limits, FIFO payment allocation |
| **Customers** | Customers · Mother & Baby Journey · Customer Loyalty | Retail CRM with consent management, maternal journey stages (antenatal→toddler) with privacy-gated sensitive fields, loyalty earn/redeem with liability accounting |
| **Marketing** | Promotions & Bundles | Percentage/fixed promotions, category/product scope, bundles with margin checks |
| **Finance** | Expenses · Accounting | Expense submit→approve→pay, chart of accounts, journals with reversal, trial balance, P&L, general ledger |
| **Insights** | Reports & Analytics | Sales summaries, top products/categories/cashiers, payment mix, inventory valuation, expiry & slow-moving reports, CSV export |
| **Administration** | Branches · Staff & Access Control · Notifications · Offline & Sync · Audit Logs · Integrations · Settings | Branch management, users & roles (75 fine-grained permissions, 7 default roles), audit trail, offline queue & sync-conflict review, integration status, org settings |

Everything is **multi-branch aware** (users see only their branch unless org-wide), **double-entry accounted** (every sale, return, receipt, payment and write-off posts a balanced journal), and **offline capable** (cash sales queue in IndexedDB and sync idempotently — see [docs/OFFLINE-SYNC.md](docs/OFFLINE-SYNC.md)).

**POS hardware works on every deployment**: thermal receipt printers (browser print, direct USB, or network printers via the local device bridge), barcode/QR scanners with zero setup, cash-drawer kicks and CODE128+QR shelf labels — configured per till in Settings → Devices ([docs/PERIPHERALS.md](docs/PERIPHERALS.md)).

## Tech stack

- **Next.js 16 (App Router)** + **React 19** + **TypeScript** (strict)
- **Tailwind CSS 4** + **shadcn/ui** component library
- **Prisma 6** + **PostgreSQL (Neon)** — 66 models (migrated from SQLite; provider is `postgresql` in `prisma/schema.prisma` with a `directUrl` for migrations)
- **Zod 4** validation, **Zustand** state, **TanStack Query**, **recharts**, **sonner** toasts
- Custom session auth (Node `crypto` scrypt + DB-backed sessions) — no third-party auth dependency
- PWA: `public/manifest.webmanifest` + service worker (`public/sw.js`) for offline app shell
- Runtime: **Bun** (also works with Node for production hosts)

## Live deployment

| Component | Value |
|---|---|
| Source (private) | https://github.com/kingstechplc-lang/repent-enterprise-pos |
| Production app | https://repent-enterprise-pos.vercel.app |
| Secured domain (connect via Vercel → Settings → Domains, then set `SITE_HOST`/`SHOP_HOST` + redeploy — runbook: docs/OWNER-HANDBOOK.md §5) | Website `repententerprise.com` · Online shop `shop.repententerprise.com` |
| Database | Neon PostgreSQL (`ep-fragrant-heart-b5mwvnpu`, `neondb`) — pooled endpoint for the app, direct endpoint for migrations |
| Hosting | Vercel (Next.js framework, connected to GitHub — every push to `main` auto-deploys) |

Environment variables on Vercel: `DATABASE_URL` (pooled Neon URL, `pgbouncer=true`), `DIRECT_URL` (direct Neon URL), plus the public-host vars once the domain is connected (`SITE_HOST=repententerprise.com`, `SHOP_HOST=shop.repententerprise.com`, optional `POS_HOST` — see the Go-Live Readiness module and docs/OWNER-HANDBOOK.md §5). Local development reads the same variables from `.env`.

## Branch / offline deployments

Any branch can also run the **full system locally on a laptop** (`APP_MODE=local`) against its own PostgreSQL database, replicating continuously with the cloud hub — the till keeps selling with no internet (receipts are namespaced per branch, e.g. `RCP-TEMA-000123`) and converges automatically when the link returns. Prerequisites are just Docker Desktop (or Node/Bun + PostgreSQL 16) plus a device registration from the hub's Administration → Offline & Sync → Server sync screen. Step-by-step guide: [docs/LOCAL_DEPLOYMENT.md](docs/LOCAL_DEPLOYMENT.md) — design and guarantees: [docs/SYNC_ARCHITECTURE.md](docs/SYNC_ARCHITECTURE.md).

## Quick start

```bash
bun install                # install dependencies (runs `prisma generate` via postinstall)
cp .env.example .env       # set DATABASE_URL + DIRECT_URL (Neon PostgreSQL)
bun run db:push            # create the schema (prisma db push, uses DIRECT_URL)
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
| [docs/DATABASE.md](docs/DATABASE.md) | Schema by domain, money-as-integer convention, stock ledger, accounting design, SQLite→PostgreSQL migration record |
| [docs/SECURITY.md](docs/SECURITY.md) | Auth, RBAC, branch isolation, audit trail, maternal-data privacy |
| [docs/OFFLINE-SYNC.md](docs/OFFLINE-SYNC.md) | PWA, IndexedDB queue, idempotent sync, conflict handling (Layer 1) |
| [docs/SYNC_ARCHITECTURE.md](docs/SYNC_ARCHITECTURE.md) | Server-to-server replication design: triggers, last-write-wins applies, bootstrap, device auth |
| [docs/LOCAL_DEPLOYMENT.md](docs/LOCAL_DEPLOYMENT.md) | Branch laptop installation (Docker or native), daily operation, backups, troubleshooting |
| [docs/PERIPHERALS.md](docs/PERIPHERALS.md) | POS hardware: thermal printers (browser/USB/bridge), barcode & QR scanners, cash drawer, shelf labels — cloud and local |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Running here, Vercel + Neon, general Node hosts |
| [docs/TESTING.md](docs/TESTING.md) | Honest verification approach and the 10 end-to-end scenarios (A–J) |
| [docs/USER-GUIDE.md](docs/USER-GUIDE.md) | Practical guide for Repent Enterprise staff, by role |
| [docs/OWNER-HANDBOOK.md](docs/OWNER-HANDBOOK.md) | The owner's Stage 10 handover pack — module map, go-live action list, daily/weekly/monthly routines, credit rules, privacy, backups |
| [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md) | Integration adapter boundaries, env var contract, current status |

## Honest environment notes

1. **Database history.** The system was originally built on SQLite (sandbox constraint) and has been **migrated to Neon PostgreSQL** for production. Money was always stored as exact integer minor units, so the migration was a provider switch plus SQL-dialect fixes (identifier quoting, `to_char` day grouping, boolean predicates, case-insensitive search via `mode: 'insensitive'`) — all verified end-to-end against the live database (auth, sales write path, balanced journals, FEFO ledger, register sessions, idempotent replay).
2. **Single user-visible route in the preview sandbox.** The preview environment only exposes `/`, so the application is a single-page app (`src/app/page.tsx`) with hash-based views (`/#/pos`, `/#/dashboard`, …); the backend lives under `/api/*`. On Vercel the same SPA is served from `/` — no route changes were needed.
3. **No test files.** The build platform forbids test-code files, so verification was done via per-module `curl` API tests and agent-browser end-to-end passes — documented honestly in [docs/TESTING.md](docs/TESTING.md).
4. **No external credentials.** Mobile money, card, SMS, WhatsApp and email credentials were not available; integration adapter boundaries report an honest `NOT_CONFIGURED` status and never simulate success — see [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md). Payment methods other than cash are recorded against clearing accounts pending statement reconciliation.

---

*Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.*
