# E-COMMERCE — STAGE 1 FOUNDATION

**Project:** Integrated E-Commerce Platform (extension of the operational POS)
**Business:** REPENT ENTERPRISE · **Technology Partner:** KINGSTECH PLC
**Program:** `docs/ECOMMERCE-STAGE0-AUDIT.md` roadmap, Stage 1 of 10
**Status:** Foundation delivered. Owner decision required before the shop is publicly enabled (see §6).

This stage adds the **foundation** the public storefront will be built on — routing, publish data model, public catalog API, RBAC keys, rate limiting and PWA partition — while the POS at `/` remains **byte-for-byte unaffected** (verified by the production regression E2E in the worklog, Task 42).

---

## 1. What was delivered

| Deliverable (audit roadmap Stage 1) | Implementation |
|---|---|
| Middleware host routing (env-driven, unknown-host→POS) | `src/middleware.ts` — see §2 |
| `src/app/shop` skeleton | `src/app/shop/layout.tsx` + `page.tsx` — see §5 |
| Public catalog read API | `src/app/api/public/shop/*` — see §4 |
| Publish data model | `EcommerceProductSettings` + `EcommerceCategorySettings` (additive-only, §3) |
| `ecommerce.*` RBAC | `ecommerce.catalog.view` / `ecommerce.catalog.manage` (`src/lib/permissions.ts`; SUPER_ADMIN only by default — grant more via the role editor) |
| Public rate-limiter | `src/lib/rate-limit.ts` + `route({ rateLimit })` in `src/lib/api.ts` — see §4.3 |
| SW/manifest partition groundwork | `public/sw.js` **v4** + `public/shop-manifest.webmanifest` — see §7 |
| Dev-routing docs | §2 + `.env.example` comments — `/shop` works with no domain |

## 2. Routing: how the two experiences are separated

**Today (no domain purchased yet):** `SHOP_HOST` is unset → the middleware is a **strict no-op**. The POS lives at `/` exactly as before, and the storefront is reachable directly at **`/shop`** (path-based routing — this also works on `repent-enterprise-pos.vercel.app` and localhost).

**When the shop domain exists:** set `SHOP_HOST=shop.repententerprise.com` in the Vercel project env and redeploy (middleware env is applied per deployment). Then:

- Requests to the shop host are **rewritten** into the `/shop` segment (the URL the customer sees stays clean, e.g. `https://shop.repententerprise.com/` serves `/shop` content) — real, SEO-friendly URLs.
- The POS host (`POS_HOST`, optional), every `*.vercel.app` preview, localhost and **any unknown host pass through unchanged** — the POS experience is the default, preserving today's behavior exactly.
- The middleware **never** touches `/api/*`, `/_next/*`, `/brand`, `/icons`, the service worker, manifests, `robots.txt` or any file-like path — POS and public API traffic are structurally unaffected.
- Staff (`re_session`, host-only cookie) and future customer sessions can never cross subdomains — free isolation, verified in the Stage 0 audit §6.

## 3. Publish data model (additive-only, applied in-build to Neon)

Online visibility lives in **sidecar settings rows**; the hot `Product`/`Category` tables only gained a nullable back-relation:

- `EcommerceProductSettings` — `productId` (unique) + `published`, `featured`, `slug` (globally unique), `onlineDescription`, `onlinePriceOverride` (pesewas; `null` = mirror the POS retail price), `seoTitle`, `seoDescription`, `sortOrder`, timestamps; indexes `(orgId, published, sortOrder)` and `(orgId, featured)`.
- `EcommerceCategorySettings` — `categoryId` (unique) + `published`, `sortOrder`.
- Shop master switch: the existing `Setting` row `ecommerce` (`{ "enabled": boolean }`, default **false** — honest pre-launch state).

**Visibility rules (deliberate, simple, documented):**
- A product appears in the public catalog **iff its own `published` flag is true** and the product is active.
- Category publish flags control **navigation visibility only** (chips/filters). Browsing a published category shows its published products across its subtree (two-level tree).
- Publish write API (groundwork for the Stage 2 publishing UI): `PATCH /api/ecommerce/catalog/products/{id}` and `/categories/{id}` (org-checked, active-checked, slug shape `[a-z0-9-]` 2–120 chars, slug uniqueness `409 SLUG_TAKEN`, price override must be a non-negative integer, all audited), `GET /api/ecommerce/catalog/products|categories` publish-state listings, `GET|PATCH /api/ecommerce/catalog/settings` for the master switch.

## 4. Public catalog API (no auth, rate-limited)

Base path: `/api/public/shop/*`. Same envelope as the rest of the API. All amounts are **integer pesewas**, server-computed (`onlinePriceOverride ?? retailPrice`) — the browser never submits money.

### 4.1 Endpoints
| Method + path | Returns |
|---|---|
| `GET /api/public/shop/config` | `{ enabled, org: {name, phone, address, email}, currency, currencySymbol }` |
| `GET /api/public/shop/categories` | `{ items: [{id, name, parentId, sortOrder}] }` — published only; `[]` when the shop is disabled |
| `GET /api/public/shop/products?q&categoryId&featured&sort&page&pageSize` | `{ items, total, page, pageSize }` — `sort` ∈ `featured\|name\|price-asc\|price-desc` |
| `GET /api/public/shop/products/{slug}` | Public product detail; **404** for anything unpublished/unknown (no existence oracle) |

### 4.2 Public projection (security invariant — never violate)
`slug, name, brand, unit, price, description, imageUrl, featured, categoryName, inStock`. **NEVER**: `costPrice`, supplier data, staff data, reorder levels or stock quantities — availability is an **honest boolean only** (`quantity − reserved > 0` org-wide, `true` for non-tracked products). `src/lib/ecommerce/catalog.ts` is the single source of truth shared by the API **and** the server-rendered shop pages.

### 4.3 Rate limiting
`route({ public: true, rateLimit: 'public.shop.read' })` — sliding window per client IP, **default 60 requests / 60 s**, env-tunable via `PUBLIC_RATE_LIMIT_MAX` / `PUBLIC_RATE_LIMIT_WINDOW_MS`. Over budget → `429 RATE_LIMITED` with a `Retry-After` header. **Honest limitation:** the window state is in-process memory → the limit is **per serverless instance**, not global; it stops single-client hammering but is not a DDoS control. Sensitive public mutations of later stages (accounts, payments) will use the DB-backed `LoginAttempt` pattern or a global store before launch.

## 5. The shop skeleton (`/shop`)

Server-rendered from the catalog service (`force-dynamic` — live data, never prerendered at build). Honest states:

- **Shop disabled (today's pre-launch state):** branded "Our online shop is coming soon" hero with the real phone number.
- **Enabled + nothing published:** "No products published yet — items will appear here as they are published from the POS."
- **Enabled + published products:** brand header, published-category chips, catalogue grid — name, brand, category, **server-computed GHS price**, `In stock` / `Out of stock` badge, product image (or letter placeholder).

The shop layout is its own surface: own scroll container on desktop (the POS root layout's `lg:overflow-hidden` body rule cannot clip it), sticky header, **sticky KINGSTECH credit footer** on every state, `noindex` until Stage 2 turns SEO on deliberately, and its own manifest (`shop-manifest.webmanifest`, scope `/shop`). Cart, accounts, PDP and checkout are Stages 2–4 — the skeleton proves the full chain (publish → public API → server-rendered page) end to end.

## 6. Operational status — HONEST

- The shop **master switch is OFF by default** (pre-launch). The storefront shows the coming-soon state until the owner flips `PATCH /api/ecommerce/catalog/settings {enabled:true}` (a Stage 2 admin UI will expose this; today it is API-only).
- Nothing is published by default. Publishing happens explicitly per product/category via the admin API.
- No customer data, no orders, no payments exist in this stage — nothing public can mutate state.
- Domain routing is **dormant** (no `SHOP_HOST` set); path-based `/shop` works everywhere today. Buying + connecting the domain is an owner action (Stage 9 runbook).
- Verified live on production (worklog Task 42): middleware no-op regression, shop skeleton states, publish round-trip (enable → publish real product → visible on `/shop` → disable → coming-soon), public API contracts, 401/404/409 paths, rate-limit 429 + `Retry-After`, SW v4 partition, zero console/runtime errors. Hostname routing itself requires the real domain — verified by code review + reasoning, honestly marked UNVERIFIED-until-domain.

## 7. PWA partition groundwork

`public/sw.js` bumped to **v4** (all clients auto-update; old caches purged on activate):

- Navigations to `/shop*` get their **own inline offline fallback** (never the POS shell).
- Only the POS document (`/`) is ever cached under the `'/'` shell key — shop HTML can never evict the offline POS shell.
- `/shop` links its own manifest (`shop-manifest.webmanifest`: name "Repent Enterprise — Online Shop", start/scope `/shop`) so installing the shop never installs the POS shell. The POS manifest is untouched.

## 8. Process tightening (audit §17.9)

- `db:push` no longer passes `--accept-data-loss` — a destructive push against the live Neon DB now **fails loudly** instead of proceeding. Additive pushes (the only kind this program makes) are unaffected. The in-build `apply-schema.mjs` never had the flag.

## 9. What comes next (Stage 2 — storefront)

Public storefront pages (home sections, category browse, product detail pages, search/filters), the **publishing admin UI** in the POS (catalog table with publish toggles/slug/SEO editors), the product image pipeline wiring (multi-image via the Stage 1 storage providers), and SEO (per-host metadata, OG, sitemap, robots, structured data — flipping `noindex` on). Then Stages 3–4 bring the cart, customer accounts, checkout and orders.

*Developed and Powered by KINGSTECH PLC*
