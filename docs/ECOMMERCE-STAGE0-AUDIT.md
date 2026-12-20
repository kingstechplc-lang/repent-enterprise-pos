# REPENT ENTERPRISE — E-Commerce Platform — STAGE 0 AUDIT REPORT

**Project:** Integrated E-Commerce Platform (extension of the operational POS)
**Business:** REPENT ENTERPRISE · **Technology Partner:** KINGSTECH PLC
**Branch:** `feature/repent-enterprise-ecommerce` (recovery point = `main` @ `29f4365`)
**Audit date:** 2026-12-17 (Africa/Accra)
**Status:** STAGE 0 ONLY — audit complete, awaiting owner approval. No e-commerce code has been written.

> Execution rule honored: AUDIT FIRST. REPORT VERIFIED FINDINGS. OBTAIN APPROVAL. IMPLEMENT IN STAGES.
> Everything below was verified by reading the actual source, schema, configuration, deployment state
> and the live production deployment. Items that could not be verified are marked **UNVERIFIED**.

---

## Baseline state (verified)

| Item | Verified value |
|---|---|
| Repository | `github.com/kingstechplc-lang/repent-enterprise-pos`, default branch `main` @ `29f4365`, working tree clean |
| Production | `https://repent-enterprise-pos.vercel.app` — Vercel deployment `dpl_9geJJHuDx…` state **READY / PROMOTED**, built from `main @ 29f4365`, HTTP 200 |
| Stack | Next.js `^16.1.1` (App Router), React 19, TypeScript 5 (strict), Tailwind 4 + shadcn/ui, Prisma `^6.11.1`, Neon PostgreSQL (pooled `DATABASE_URL` + direct `DIRECT_URL`), zod 4, framer-motion, recharts, ExcelJS, sharp |
| App shape | One client page `/` (`src/app/page.tsx` → `AppShell`) with hash-based views (`#/pos`, `#/dashboard`, …), 37 registered modules, 126 API route files, no other page routes |
| Database | 81 Prisma models, **all money is integer pesewas** (no floats), no Prisma enums (string + `src/lib/types.ts` constants), no `prisma/migrations/` — additive `prisma db push` lifecycle, schema applied during Vercel build by `scripts/apply-schema.mjs` |
| Deployment config | No `vercel.json`, no `middleware.ts` (verified absent), `next.config.ts`: `output:"standalone"`, `serverExternalPackages:["exceljs"]`; build = `apply-schema.mjs` → `next build` → standalone copies |
| Payments | Paystack gateway (Task 40) fully implemented, honest `PAYSTACK_NOT_CONFIGURED` state — pending: merchant keys, webhook registration, 17-case sandbox matrix, controlled live payment |
| Documentation | 12 docs in `docs/` incl. `PAYSTACK_INTEGRATION.md`, `ARCHITECTURE.md`, `SECURITY.md`, `TESTING.md`; `worklog.md` through Task 40 |

---

## 1. Repository and technology verification

- Local `main` = production HEAD `29f4365`; Vercel API confirms the promoted production deployment was built from exactly this SHA (`state: READY`, `readySubstate: PROMOTED`); live URL responds HTTP 200.
- Exact versions from `package.json`: `next ^16.1.1`, `react/react-dom ^19.0.0`, `prisma/@prisma/client ^6.11.1`, `tailwindcss ^4`, `zod ^4.0.2`, `zustand ^5.0.6`, `@tanstack/react-query ^5.82.0`, `next-auth ^4.24.11`, `sharp ^0.34.3`, `z-ai-web-dev-sdk ^0.0.18`.
- **Vestigial dependencies (installed but unused — verified by exhaustive import search):** `next-auth` (custom auth is used instead), `@tanstack/react-query` (custom `useList` + `api-client.ts` is used), `sonner` (Radix toaster is used), `next-intl` (hardcoded `en-GH`/`Africa/Accra` formatting is used). These add confusion risk; removal is optional cleanup, not required.
- Build/deploy chain: `build` = `node scripts/apply-schema.mjs && next build && standalone copies`. `apply-schema.mjs` runs `prisma db push --skip-generate` against `DIRECT_URL` **during the Vercel build**, only when the URL matches `*.neon.tech` — additive schema changes reach production automatically with each deployment, before new code serves.
- `db:push` script contains `--accept-data-loss` (hazard flag on a production DB — see §17 risks; additive changes have never triggered data loss, but the flag should be tightened during this program).

## 2. Existing POS architecture

- **Routing:** single-page hash-routed app. `src/app/page.tsx` renders `AppShell` (`src/components/app/app-shell.tsx`); view state lives in the Zustand store (`src/components/app/store.tsx`); URL form `#/pos`. Module registry = `Modules` map (37 lazy components) + `NAV` registry (`src/components/app/nav.ts`, 10 groups) with per-item permission keys; sidebar filters by permission and an effect falls back to the first permitted view.
- **Modules (37):** dashboard, pos, outreach, sales, print-center, returns, payments, gateway-payments, products, inventory, batches, stocktakes, transfers, warehouses, purchases, suppliers, wholesale-orders, wholesale-customers, price-lists, customers, journeys, loyalty, promotions, expenses, accounting, reports, ai, branches, storefronts (physical shops), staff, notifications, sync, audit, integrations, settings.
- **API pattern:** every route file wraps handlers with `route()` from `src/lib/api.ts` — session → permission check → zod validation → Prisma → `audit()` → envelope `{ok, data|error}`. 125 of 126 route files use it (exception: the Paystack webhook, which authenticates by HMAC-SHA512 signature).
- **Offline/replication:** POS offline cash sales queue in IndexedDB with idempotent backoff sync; a full server-to-server replication layer (`src/lib/sync/*`, Postgres triggers + outbox) supports branch-laptop deployments (`APP_MODE=local`).
- **Realtime:** none (polling + `navigator.onLine`). No websockets anywhere.
- **PWA:** `public/sw.js` (`re-pos-v3`) caches the POS shell for `/`, network-first for navigations, never caches `/api/*`; registered production-only by the POS app shell. `public/manifest.webmanifest` scopes the entire origin as “Repent POS”.
- **Printing:** `src/lib/print-receipt.ts` (thermal 58/80 mm + generic A4 `printSheet`), `src/lib/peripherals/{printer,escpos}.ts` (browser/WebUSB/device-bridge ESC/POS), central receipt queue (`ReceiptQueueItem`) for printer-less shops. Receipts were conformed in Task 39 (branch header, SKU lines, bold TOTAL, cash tendered + bold CHANGE, KINGSTECH credit).

## 3. Existing product and inventory architecture

**Catalog** — `Product` (sku `@@unique([orgId,sku])`, barcode, name, description, brand, unit, `costPrice` weighted-avg, `retailPrice`, `wholesalePrice`, tax category, `trackStock`, `trackBatches`, `reorderLevel`, bookshop/babycare attribute fields, **`imageUrl` exists but is dead schema — zero code references**). `Category` is hierarchical (`parentId`, closure helpers in `src/lib/categories.ts`). `ProductVariant` (attributes JSON `{size,color,pack…}`, price/cost override). `PriceList` + `PriceRule` quantity breaks (wholesale tiers). `TaxCategory` (basis points, org default `taxInclusive`). Promotions (`PERCENT` bp / `FIXED` pesewas, scope ALL/CATEGORY/PRODUCT, window, minQty) and bundles exist server-side and are applied by `src/lib/pricing.ts` — **server-authoritative pricing** already the established pattern. **No online-visibility, slug, publish flag or multi-image support exists today.**

**Inventory** — `InventoryBalance` (productId×variantId×locationId: `quantity` maintained balance + `reserved` **which is read everywhere (available = quantity − reserved) but has no writer — dead today**); `StockMovement` append-only ledger (14 signed movement types, `balanceAfter`, refType/refId); `StockBatch` with FEFO allocation (`src/lib/inventory.ts`); stock transfers, stocktakes, adjustments, write-offs, purchase receiving (weighted-avg cost), outreach stock trips — all write through the single `applyStockMovement()` transactional service.
**Concurrency finding (important):** POS checkout (`src/app/api/pos/checkout/route.ts`) pre-checks availability with an aggregate, then updates balances via read-compute-write inside one `$transaction` — **no `SELECT … FOR UPDATE`, no conditional atomic decrement**, and `InventoryBalance` has **no unique constraint** on (product, variant, location). A parallel-checkout lost-update/oversell window exists today. Gateway-paid sales deduct with `allowNegative: true` (“money already collected — the sale must complete”) and push a WARNING notification on shortage. An online storefront sharing this DB **must** add reservation/locking semantics (§14).

## 4. Existing customer and branch architecture

- **Customer** model already carries: code, name, phone, email, address, type `RETAIL|WHOLESALE`, `deliveryAddress`, `deliveryNotes`, credit fields (`creditLimit`, `creditTermsDays`), price list, group (`CustomerGroup.discountBp`), consents (`CustomerConsent`), Mother & Baby journeys, loyalty (account + transactions). Customer credit is wholesale-only via `Invoice` + `CustomerPayment` FIFO allocation with double-entry journals (POS rejects `CREDIT`).
- **Branch / Warehouse / StockLocation / Storefront:** `Branch` (code, address, phone, timezone, isActive), `Warehouse` (CENTRAL/BRANCH), `StockLocation` (unified bins: SALES_FLOOR/STORAGE/RECEIVING/QUARANTINE/PICKING/PACKING/DISPATCH/STAGING), and `Storefront` = **a physical shop within a branch** (receiptPrinting DIRECT/CENTRAL). ⚠️ Naming collision: “storefront” is taken; the online store must use different naming (`Shop…` / `Ecommerce…`).
- Everything is `orgId`-scoped; branch-scoped stock and branch-scoped users; multi-branch, single-org design confirmed.

## 5. Existing payment and integrations architecture

- **POS payments:** DB registry `PaymentMethod` (Cash/Card/Mobile Money/Bank Transfer; CARD/MOMO/BANK recorded as `PENDING_VERIFICATION` with mandatory reference — never auto-confirmed; statement reconciliation). `SalePayment` (method, amount, tendered, reference, `status CONFIRMED|PENDING_VERIFICATION`, plain `gatewayPaymentId` link). Sale statuses include `PENDING_PAYMENT` (unpaid sale with zero stock movement) — the pattern online orders will reuse.
- **Paystack gateway (Task 40, `src/lib/paystack.ts` + `src/lib/payments/gateway.ts`):** production-grade trust chain — server-priced pending sale → unique reference (`GatewayPayment.reference @unique`) → MoMo `/charge` push or hosted checkout → **webhook HMAC-SHA512 + mandatory re-verification against Paystack verify API** (amount/currency/reference/status must all match) → **exactly-once completion via atomic `updateMany` claim** → SalePayment CONFIRMED + stock deduction + journal + register totals in one transaction. Refunds are created `pending` and only marked processed after provider confirmation. Network failures never mark payments failed (retry/pending). Reconcile sweep + pending tray + `?payref=` server-verified return dialog. Status machine: `pending | processing | successful | failed | cancelled | expired | reversed`. **Honest operational status: NOT operational — needs merchant test/live keys, webhook registration, sandbox matrix, controlled live payment.** This gateway core is directly reusable for online orders (§15).
- **Integrations module:** env-driven honest status (`NOT_CONFIGURED|CONFIGURED`) — Paystack implemented; AI assistant functional (server-only `src/lib/zai.ts`); CSV/Excel export functional. **SMS / WhatsApp / Email have NO sending code anywhere** — only env var names and status cards. Order notifications therefore need a provider decision from the owner (§21).
- **Notifications:** in-app `Notification` model only (INFO/WARNING/CRITICAL/SYNC) — no templates, no delivery logs, no external sends.

## 6. Existing authentication and RBAC architecture

- **Custom auth (no next-auth usage):** scrypt password hashing (`src/lib/auth.ts`, timing-safe verify), opaque session tokens (SHA-256 stored, `re_session` httpOnly SameSite=Lax cookie, 12 h, secure in production), login rate limiting via `LoginAttempt` (5/15 min), admin-driven password reset (revokes sessions). No self-service password recovery — a customer account system needs its own recovery flow (§12).
- **RBAC:** 89 permission keys (`src/lib/permissions.ts`, deny-by-default, super-admin bypass), 7 seeded role templates (SUPER_ADMIN, BRANCH_MANAGER, CASHIER, INVENTORY_OFFICER, WAREHOUSE_MANAGER, WHOLESALE_REP, ACCOUNTANT), `RolePermission` table, role editor UI in the Staff module. Enforcement is server-side in `route({permission})`; the UI only mirrors it. Users are branch-scoped, optionally shop-bound (un-bypassable via `resolveStorefront`) and optionally POS-category-scoped.
- **Cookie scope fact (matters for subdomains):** `re_session` sets **no `Domain` attribute → host-only cookie**. Staff sessions on `pos.example` never leak to `shop.example` — exactly the isolation the spec requires.
- **No middleware exists** — there is no request-level routing/protection today; everything is route-level. Public endpoints today are only: `GET /api` (stub), `GET /api/setup/status`, `POST /api/setup/wizard` (locked after first user), `POST /api/auth/login`, `GET /api/sync/status`, and the HMAC-authed webhook.

## 7. Current deployment and routing configuration

- Vercel project `repent-enterprise-pos` (team KINGSTECH PLC): production deploys automatically from `main`; **no `vercel.json`**, **no middleware**, no rewrites/headers/images config; `output: standalone`. Local sandbox uses a Caddy gateway (`:81 → :3000`, `XTransformPort` mechanism) — deployment-independent.
- Env contract (names only): `DATABASE_URL`, `DIRECT_URL`, `PAYSTACK_SECRET_KEY`, `NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY`, `PAYSTACK_WEBHOOK_SECRET`, SMS/WhatsApp/SMTP/AI vars, sync vars — all documented in `.env.example`; secrets never in DB or repo.
- `public/robots.txt` allows all crawlers; **no sitemap**; layout metadata has no Open Graph/canonical/metadataBase. SEO foundation for a public storefront is therefore a Stage 2 build item.
- Docs: `docs/` (12 files) + `worklog.md` through Task 40. Two minor doc drifts found: `docs/INTEGRATIONS.md` still lists retired `PAYMENT_GATEWAY_*` vars; docker-compose healthcheck points at an auth-protected endpoint. Opportunistic fixes, no impact.

## 8. Feasibility of one Next.js application with multiple subdomains

**Verdict: FEASIBLE and recommended — one app, one repo, one Vercel project, one Neon DB, host-based routing.**

Evidence and conditions:
- Next.js 16 supports `middleware.ts` (currently absent → zero conflict introducing it). Middleware runs on Vercel edge per request, can branch on `request.headers.get('host')`, rewrite/redirect accordingly, and can exclude static assets via matcher config.
- Vercel binds multiple domains to one project; HTTPS is automatic per domain. Preview deployments (`*.vercel.app`) keep working because middleware will **default unknown hosts to the POS experience** (preserves today’s behavior exactly).
- Cookie isolation is free (host-only cookies, §6): staff and customer sessions can never cross subdomains — the spec’s separation requirement is satisfied by design rather than by effort.
- Single build contains both experiences; the storefront is served from real App Router segments (SEO requirement) that the POS host never exposes.

**Conditions / caveats (must be handled in Stage 1–2):**
1. Partition the PWA surface: `manifest.webmanifest` and `sw.js` currently scope the whole origin as “Repent POS”. Storefront needs its own manifest path; the SW must stop serving the POS shell as offline fallback for storefront navigations (today it would).
2. Root layout: `body` carries `lg:overflow-hidden` (the desktop POS shell owns scrolling) and global print CSS hides everything except `#receipt-print`/`#report-print` — the storefront segment must not inherit these behaviors.
3. Local development must work without a purchased domain (spec §27): storefront paths must be directly reachable (documented dev routes, e.g. `/shop/…`), with hostname routing active only when real domains exist. The current sandbox preview panel renders only `/`; POS regression stays visible there, and storefront verification runs against Vercel preview/production deployments via the established E2E methodology.
4. `x-forwarded-host` must be honored for Paystack callbacks and canonical URLs (the gateway already uses it correctly).

**Alternative (separate app/repo/Vercel project) — rejected unless the owner overrules:** it would duplicate the service layer, double deployments and maintenance, complicate DB access and cookies, and violate the spec’s “do not create a second project automatically”. One app wins on every axis given the shared-database requirement.

## 9. Recommended domain architecture

- Proposed (per spec, to be confirmed when purchased): apex `repententerprise.com` → configurable (redirect to shop or a business landing), `shop.repententerprise.com` → storefront, `pos.repententerprise.com` → existing POS/admin SPA.
- **Environment-driven, nothing hardcoded:** new vars `NEXT_PUBLIC_SITE_URL`, `SHOP_HOST`, `POS_HOST` (documented in `.env.example`; absent → POS-only behavior identical to today). Middleware maps: known shop host → storefront segment; known POS host or apex → POS; **unknown hosts (vercel.app previews, localhost) → POS default**.
- Storefront is implemented as real routes (`src/app/shop/…`) with per-host metadata (title/description/OG/canonical), `sitemap.ts` and `robots.ts` — SEO requires real URLs, which hash routing cannot deliver; the POS stays exactly as-is at `/`.
- DNS records will be documented from the **actual** Vercel domain instructions at handover (no invented targets), per spec §27.

## 10. Shared database and services strategy

- **One Neon database, additive-only evolution** (established `db push` + in-build `apply-schema.mjs` pattern; no destructive renames; plain-id links where FK risk is real).
- **Reused services as-is:** `db` client, `src/lib/money.ts` (pesewas), `pricing.ts` (server-authoritative price engine), `categories.ts` (closure), `inventory.ts` (`applyStockMovement`, FEFO), `numbering.ts` (atomic codes), `accounting.ts` (double-entry journals), `api.ts` (`route()` guard, audit, pagination, idempotency), `paystack.ts` + `payments/gateway.ts` core (verify/claim/refund), `api-client.ts`, shared UI primitives, print libs, notification model, audit log.
- **New services (thin, built on the above):** shop catalog (visibility-filtered projection — never exposes cost/supplier/stock internals), cart (server-validated, guest + registered), shop order lifecycle, reservation manager, delivery-rate calculator, customer account auth, coupon validator, public order status, notification dispatcher (once a provider is chosen).
- **POS financial bridge:** when an online order completes fulfilment it creates a `Sale` (new channel value `ECOMMERCE`, plain link from the order) so revenue, journals, reports and stock remain one ledger — online vs physical stays distinguishable in every report. (Flagged for owner confirmation, §21.)

## 11. Existing features that can be reused (verified)

Auth/route wrapper/audit/idempotency; scrypt hashing for customer accounts; RBAC + role editor for new `ecommerce.*` permissions; product/category/variant/tax/pricing/promotion engines; branch/warehouse/stock-location model; inventory ledger + FEFO + adjustments/transfers/stocktakes; Pesewas money + numbering + double-entry accounting + reports engine + exports; Paystack verify/claim/refund core + webhook security + reconciliation; receipt printing (thermal/A4) and print queue; customer model (incl. delivery fields, consents, loyalty); in-app notifications; PWA/offline (POS side); docs + worklog conventions; production E2E verification methodology.

## 12. Missing e-commerce capabilities (gaps to build)

1. Hostname routing middleware + env config (none exists).
2. Public catalog API + online publish/visibility data + slugs + SEO metadata.
3. Product image pipeline (multi-image, upload, storage — **no image handling exists today**; `sharp` is installed; storage needs a decision: Vercel Blob vs DB).
4. Shopping cart (guest + persistent) with server-side recalculation.
5. Customer account system (registration/login/recovery — separate from staff auth; phone-first recommended for Ghana).
6. Multi-address book per customer.
7. Online order entity + lifecycle + status history + admin order center inside the POS UI.
8. Delivery zones/rates + free-delivery thresholds + COD rules (business data absent).
9. Checkout with delivery vs collection, branch collection selection.
10. Staffless Paystack flow for public orders (adapt `preparePendingSale` trust inputs; reuse verify/claim core).
11. Inventory reservations with expiry (the `reserved` column is read but never written today) + overselling hardening for concurrent online+POS traffic.
12. Coupons (Promotion exists; coupon codes + redemption tracking do not).
13. Returns/refunds for online orders (POS returns exist; online RA flow does not).
14. Reviews/ratings + moderation (nothing exists).
15. Email/SMS/WhatsApp sending (nothing exists — providers must be chosen).
16. SEO: sitemap, robots, OG, structured data (none exist).
17. Rate limiting for public endpoints (only login is rate-limited today).
18. Homepage content management (banners/featured sections).
19. Customer-facing order tracking with secure guest access (order code + separate access token, not predictable IDs).

## 13. Proposed database changes (additive-only, subject to approval)

Following the established pattern: additive `db push`, integer money, string statuses + `src/lib/types.ts`, plain-id links where FK constraints add risk, `Ecommerce*`/`Shop*` naming (avoiding the taken `Storefront`), audit fields + timestamps everywhere.

| New model | Key fields (money = Int pesewas) | Purpose |
|---|---|---|
| `EcommerceProductSettings` | productId @unique, published, featured, slug @unique, onlineDescription, onlinePriceOverride?, seoTitle/Description, sortOrder | Online visibility without touching the hot `Product` table |
| `ProductImage` | productId, url, alt, sortOrder, isPrimary | Multi-image catalog |
| `EcommerceCategorySettings` | categoryId @unique, published, sortOrder | Category visibility |
| `ShopCustomerAccount` | customerId? @unique, phone @unique, email? @unique, passwordHash (scrypt), isActive, verifiedAt?, lastLoginAt, prefs JSON | Customer identity (staff User model untouched) |
| `CustomerAddress` | customerId, label, recipientName, phone, region, city, street, directions, isDefault | Address book |
| `ShopCart` / `ShopCartItem` | token @unique / customerId?, items (productId, variantId, qty) | Guest + registered carts |
| `EcommerceOrder` / `…Item` / `…StatusHistory` | code @unique, customer/guest fields, fulfilment DELIVERY|COLLECTION, branchId, status machine, paymentStatus, subtotal/discount/delivery/total, couponId?, idempotencyKey @unique, saleId? (plain), history rows | Online order lifecycle |
| `InventoryReservation` | productId, variantId, locationId, quantity, refType/refId, status ACTIVE|CONSUMED|RELEASED, expiresAt | Stock reservation with TTL |
| `DeliveryZone` | name, areas JSON, rateType FIXED|ORDER_VALUE, rate, freeOver?, minOrder?, isActive | Delivery pricing |
| `EcommerceCoupon` / `CouponRedemption` | code @unique, PERCENT bp / FIXED pesewas, window, limits, scope / (couponId, orderId, customerId?) | Coupon codes |
| `ProductReview` | productId, rating 1–5, title?, body, status PENDING|APPROVED|REJECTED, verifiedPurchase | Reviews (if enabled) |
| `Setting` key `ecommerce` | existing Setting JSON pattern | Store config: COD rules, collection branches, homepage content defaults |

Existing models needing **additive** touches: `Sale.channel` value `ECOMMERCE` (code-only), new permission keys, `InventoryBalance` unique constraint candidate (deferred — risky on hot table; reservations + conditional updates close the oversell window instead). No existing table is renamed or dropped. **Production data is never touched.**

## 14. Shared inventory strategy

- Source of truth remains `InventoryBalance` + `StockMovement`; **available = quantity − active reservations** (the existing formula — we give `reserved` real writers via explicit `InventoryReservation` rows with TTL, consumed/released exactly once through a status machine).
- Online order placement reserves stock (before payment) inside the same transaction as order creation; expiry sweeper releases stale reservations; cancellation releases exactly once (terminal statuses make double-release impossible); fulfilment consumes reservations via the single `applyStockMovement()` path (`type:'SALE'`, `refType:'EcommerceOrder'`) — **no double deduction by construction**.
- **Overselling prevention for the storefront:** atomic conditional updates (`updateMany({ where: { id, quantity: { gte: required } } … })`) or `SELECT … FOR UPDATE` inside `$transaction` — eliminating the verified lost-update window for the online path. The POS path stays untouched in early stages (protecting POS stability), with the same hardening recommended afterwards.
- Unlike POS gateway sales (which complete after money is collected, `allowNegative:true`), **online orders reserve stock before payment initialization** — an online sale can never be paid for stock that cannot be honoured.
- Fulfilment allocation: collection orders → the selected branch’s locations; delivery orders → the configured fulfilment branch/warehouse (never arbitrary). Returns restock only through the existing inspected-returns flow.

## 15. Checkout and payment strategy

- Cart → checkout validation matrix (§10 of the spec: published/active/price-current/quantity/stock-reservable/zone-serviceable/method-enabled/coupon-valid) → `EcommerceOrder` created in one transaction with reservations and an idempotency key (replays return the same order — duplicate submission impossible).
- **All amounts server-computed** (pricing.ts + delivery config + coupon rules); the browser submits only product/variant/qty + delivery choices — never money.
- Payment methods: **Paystack online** (hosted checkout for card + MoMo push for MTN/Telecel/AirtelTigo) reusing the Task 40 trust chain — unique reference, webhook HMAC + provider re-verification, exactly-once atomic claim, refunds provider-confirmed only — adapted to a **staffless, public, reference-authenticated** flow (new public initialize/status endpoints, rate-limited; callback URLs built from the forwarded shop host). **COD** as a separate method: order confirmed with amountDue; recorded as paid only when staff confirm collection (never at order time).
- Order status vs payment status are distinct fields throughout; pending payments recover via pending-tray + reconcile sweep + `?payref=`-style server-verified returns; delayed webhooks cannot create duplicate payments/sales (same claim mechanism as Task 40).

## 16. Delivery and collection strategy

- Status machines exactly as specified: DELIVERY `awaiting_processing → preparing → ready_for_dispatch → assigned → out_for_delivery → delivered | delivery_failed | returned`; COLLECTION `awaiting_processing → preparing → ready_for_collection → collected | cancelled`; every transition permission-checked, audited and appended to order history; customers see the same timeline via a public, token-guarded status endpoint.
- Collection is offered only from branches configured for it; delivery only to configured zones with owner-supplied rates (flat/zone/value-based + free-over threshold + minimum order). **No invented delivery prices or coverage** — the system is configured with the owner’s real zones before launch.
- Delivery assignment: starts as staff assignment (existing User) + agent name/phone fields on the order; a dedicated `DeliveryAssignment` model is only added if reporting demands it. Failed deliveries record reason + next action; COD collected amounts flow into the existing register/cash and reconciliation model.

## 17. Security risks (verified findings ranked)

1. **Oversell race window** (§3/§14) — fixed for the online path via reservations + conditional atomic updates.
2. **New public attack surface:** every public endpoint needs strict zod, route-level rate limiting (generalizing the existing `LoginAttempt` pattern), enumeration-safe responses, ownership checks, and public projections that can never leak `costPrice`, supplier data, staff data or precise stock levels (availability display only).
3. **Guest order access:** order code + independent access token (unguessable), never sequential IDs alone.
4. **CSRF/session:** SameSite=Lax cookies + JSON-only mutations + Origin checks on public mutations; host-only cookies guarantee staff/customer separation across subdomains; customer auth uses a separate cookie/model from staff auth.
5. **Webhooks:** existing HMAC-SHA512 + provider re-verification reused; replay/duplicate idempotent (verified).
6. **Uploads:** images validated (mime/size), re-encoded via sharp, stored per the storage decision; no user-controlled HTML (product descriptions rendered as sanitized markdown).
7. **SEO leakage:** sitemap/robots expose only published catalog; POS/admin routes excluded; structured data reflects real prices/availability.
8. **PII (Ghana Data Protection Act, 2012 (843)):** consent model exists (`CustomerConsent`) and is reused; a storefront privacy notice, purpose-limited marketing consent, and account-deletion path are launch requirements; DPC registration recommended.
9. **Process risks:** `db:push --accept-data-loss` flag should be replaced with a guarded workflow during this program; schema-touching deploys scheduled off-peak; `docs/INTEGRATIONS.md` legacy gateway vars fixed.
10. **PWA scope:** SW/manifest partition before storefront launch (§8 caveats).

## 18. Testing strategy

- Methodology: **staged Vercel preview deployments + live end-to-end verification via agent-browser** (the exact process used to verify Tasks 35–40 in production), plus a full POS regression suite re-run at every stage gate. No claims without live evidence.
- Storefront: render, catalog-only-published (unpublished product is unreachable), search/filters, cart ops + persistence, price-tamper rejection (server re-pricing), checkout validation matrix, duplicate submission, guest + registered paths.
- Payments: Task 40’s 17-case matrix re-run against the order flow in Paystack **sandbox** (test keys — no real customer charges), incl. signed/invalid/duplicate webhooks, amount/currency mismatch, pending recovery, refund provider-confirmation, provider outage (network failure ≠ payment failure), COD collection accounting.
- Inventory: concurrent checkout scripts (parallel same-SKU orders → exactly available qty sold), reservation TTL expiry, cancellation releases once, POS+online simultaneity.
- Security: cross-customer order access, unauthenticated admin API 401s, forged guest tokens, webhook replay, injection probes, rate-limit checks.
- POS regression: login/RBAC, cash sale golden path, receipts, stock integrity, reports, gateway pending tray, print center — existing production behavior must be byte-for-byte unaffected.

## 19. Implementation roadmap (stages, gated by owner approval)

| Stage | Deliverable | Gate |
|---|---|---|
| 0 | This audit report | **Owner approval to proceed** |
| 1 | Foundation: middleware host routing (env-driven, unknown-host→POS), `src/app/shop` skeleton, public catalog read API + publish data model, `ecommerce.*` RBAC, public rate-limiter, SW/manifest partition groundwork, dev-routing docs | Preview E2E + POS regression green |
| 2 | Public storefront: home, categories, catalog, PDP, search/filters, publishing admin, image pipeline (storage decision), SEO (metadata/sitemap/robots/OG/structured data) | Live preview E2E + SEO checks |
| 3 | Cart (guest+persistent) + customer accounts (register/login/recovery) + addresses + order history | E2E incl. security probes |
| 4 | Checkout + orders: server pricing, delivery/collection selection, order creation + reservations, COD, admin order center in POS UI, order documents/print | Checkout matrix green |
| 5 | Payments: staffless Paystack flow + webhooks + reconciliation + notifications (provider-dependent) | Sandbox 17-case matrix green |
| 6 | Fulfilment: reservations TTL, delivery zones/assignment, collection, dispatch, returns/restocking | Concurrency tests green |
| 7 | Advanced: coupons, homepage content mgmt, reviews (if enabled), online returns/refunds, analytics/reports extension | Feature E2E per item |
| 8 | Full security + QA + POS regression + financial reconciliation | All matrices green |
| 9 | Production readiness: docs (§28), domain+DNS (once purchased), env config, monitoring, backup/restore | Owner go-live approval |
| 10 | Handover pack (code, URLs, guides, env docs, test reports, known limitations, maintenance recommendations) | Delivered |

Stages run on `feature/repent-enterprise-ecommerce`; `main` production stays untouched until each stage gate is approved (merge = the production-traffic action, owner-approved).

## 20. Complexity and dependencies

- **Highest-complexity items:** inventory reservation correctness under POS+online concurrency (§14); staffless payment trust-chain adaptation of `gateway.ts`; hostname routing + per-host cookies/manifests; image storage pipeline (new infrastructure component); online-order → Sale financial bridging.
- **External dependencies (owner):** Paystack merchant account + sandbox/live keys (carried from Task 40); domain purchase + DNS; SMS/Email/WhatsApp provider credentials (or accept in-app-only initially); delivery zones/rates business data; product photos; COD rules; reviews on/off; staff order-processing roles.
- **Internal sequencing risks:** schema changes reach production automatically during build (additive-only mitigates); Paystack sandbox testing cannot start until keys exist (Stage 5 hard dependency — already blocking Task 40 go-live); notifications limited to in-app until providers are chosen; SEO/hostname features partially blocked until the domain is purchased (path-based behavior works meanwhile).

## 21. Decisions that genuinely require owner approval

1. **Approve this Stage 0 report and authorize Stage 1** (foundation).
2. **Domain:** purchase `repententerprise.com` (or chosen name) now, or build path-based first and add domains later?
3. **Paystack as the online payment provider** (recommended: yes — reuse Task 40 rails) + provide **sandbox test keys** (also unblocks the Task 40 matrix).
4. **Customer identity model:** phone-first accounts (recommended for Ghana; SMS OTP requires an SMS provider) or email-first (self-service recovery without SMS)?
5. **Notification providers:** choose SMS/Email/WhatsApp vendors + credentials, or launch with in-app notifications only (honest limitation)?
6. **Product images:** storage choice (recommended: Vercel Blob — small recurring cost) + who supplies product photos, or defer images (catalog launches with placeholders)?
7. **Online pricing:** mirror POS `retailPrice` exactly (recommended initially) or separate online prices?
8. **COD:** enable at launch? Rules — eligible zones, maximum value, deposit requirement?
9. **Delivery zones + rates** (business data — needed by Stage 6, ideally shaped at Stage 1).
10. **Reviews/ratings:** enabled at launch or later?
11. **Order processing staff/roles** to receive the new `ecommerce.orders.*` permissions.
12. **Financial bridge:** confirm completed online orders create POS `Sale` records (channel `ECOMMERCE`) for unified revenue/inventory (recommended: yes).
13. **VAT display** for online (org default is tax-inclusive — confirm).
14. **Stage-gate cadence:** approve per stage, or pre-approve groups (e.g. Stages 1–2)?

## Items that could NOT be verified (honest disclosure)

- **Live production DB contents** (row counts, real catalog breadth) — no direct DB credentials in this environment; structural facts verified from schema + code + prior live E2E.
- **Paystack sandbox/live behavior** — no credentials exist yet (carried Task 40 limitation); all payment-flow testing awaits owner-provided test keys.
- **Service-worker behavior on real devices against a future storefront** — requires a live test after the storefront exists.
- **Exact `ROLE_DEFAULTS` membership beyond the seeded seven roles** — verified from `prisma/seed.ts`; runtime role contents are admin-editable.
- **Remote branch inventory beyond `main`** (no authenticated fetch performed yet in this environment; the feature branch is created locally and will be pushed with this report).

---

**Recommendation:** architecture as audited fully supports the approved “one application, one database, one deployment, hostname-separated experiences” decision. No blocking technical obstacles were found. Paystack rails, RBAC, pricing and inventory infrastructures are directly reusable; the main builds are the public surface (catalog/cart/checkout/accounts), reservation-backed inventory safety, and the staffless payment adaptation.

**Awaiting owner approval to begin Stage 1. No implementation has started.**

*Developed & Powered by KINGSTECH PLC*
