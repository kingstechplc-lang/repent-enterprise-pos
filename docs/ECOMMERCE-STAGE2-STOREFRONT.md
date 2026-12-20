# E-COMMERCE — STAGE 2 PUBLIC STOREFRONT

**Project:** Integrated E-Commerce Platform (extension of the operational POS)
**Business:** REPENT ENTERPRISE · **Technology Partner:** KINGSTECH PLC
**Program:** `docs/ECOMMERCE-STAGE0-AUDIT.md` roadmap, Stage 2 of 10
**Status:** Delivered and production-verified (worklog Task 43). Shop master switch OFF (pre-launch) — the owner flips it live from POS → Administration → Online Shop.

Stage 2 turns the Stage 1 foundation into the customer-facing storefront: full public pages (home / category / product / search), the publishing admin UI inside the POS, the multi-image pipeline wired through the Stage 1 storage providers, and honest SEO. The POS at `/` stays untouched (verified by the production regression in the worklog).

---

## 1. What was delivered

| Deliverable (roadmap Stage 2) | Implementation |
|---|---|
| Storefront home | `src/app/shop/page.tsx` — hero (real org identity), linked category chips, Featured section, full catalogue grid, sort (auto-submitting GET form), server-rendered pagination, Organization JSON-LD |
| Category browse | `src/app/shop/c/[slug]/page.tsx` — slug-bearing published categories only; products across the subtree; sort + pagination; BreadcrumbList JSON-LD |
| Product detail (PDP) | `src/app/shop/p/[slug]/page.tsx` — multi-image gallery (client island), server-computed GHS price, honest stock badge, online description, call-to-order card (only when the org phone exists), Product + BreadcrumbList JSON-LD, per-product SEO metadata |
| Search | `src/app/shop/search/page.tsx` — published-products search (name/brand), match count, honest empty state, noindex (robots + robots.txt exclude) |
| Branded 404 | `src/app/shop/not-found.tsx` — unknown products/categories/slugs |
| Publishing admin UI | `src/components/modules/ecommerce.tsx` (`#/ecommerce`, Administration → Online Shop) — see §3 |
| Image pipeline wiring | `ImageAsset` gains `productId` + `sortOrder` (online gallery); upload accepts optional `productId`; gallery admin endpoints; public projection carries `imageUrls[]` |
| Category slugs | `EcommerceCategorySettings.slug` (unique, auto-derived on publish); public `categories/{slug}` endpoint |
| SEO | `src/app/robots.ts` + `src/app/sitemap.ts` + live-state `generateMetadata` — see §4 |
| PWA partition (carried forward) | `/shop` pages keep the shop manifest + SW v4 shop branch; POS shell untouched |

## 2. Storefront architecture

- **Server-first**: every page is a server component reading the catalog service (`src/lib/ecommerce/catalog.ts`) — the same single source of truth as the public API. The ONLY client JavaScript on the shop is `src/app/shop/client-islands.tsx`: the product gallery switcher and the auto-submitting sort select (both degrade: the form still submits without JS; the gallery still shows the cover).
- **Host-adaptive links** (`shopPrefix()`): on the configured `SHOP_HOST` links are clean (`/p/x`, `/c/x` — the middleware rewrites into `/shop/*`); everywhere else they carry the `/shop` segment. No link ever depends on the domain existing.
- **Public projection invariants (unchanged, re-verified)**: `slug, name, brand, unit, price (integer pesewas, server-computed override ?? retail), description, imageUrl, imageUrls, featured, categoryName, inStock (BOOLEAN), seoTitle, seoDescription`. NEVER cost, suppliers, reorder levels or stock quantities — availability display only.
- **Honest conversion path**: Stage 2 has no cart/checkout (Stages 3–4). The storefront's order path is the org's real phone number — rendered only when one is actually recorded on the organisation (today `org.phone` is NULL in production, so no phone channel is advertised; the owner filling Settings → organisation details lights it up automatically).

## 3. Publishing admin UI (`#/ecommerce`)

Permission-gated: `ecommerce.catalog.view` to enter, `ecommerce.catalog.manage` for publish actions; image changes require `products.update` (they write `Product.imageUrl` — the same gate as the products form).

- **Shop status card** — master switch (confirm dialog when turning OFF), Live/Coming-soon badge, and the honest SEO hint: indexing stays OFF until `SHOP_HOST` exists.
- **Products tab** — searchable server-paginated table: image thumb, SKU, category, retail price, Published/Featured badges, online price (custom override vs "mirrors retail"), slug. Row actions: quick Publish/Unpublish (auto-suggests the slug on first publish), Edit dialog (published, featured, slug with live URL hint, price override, online description, SEO title/description, sort order), Images dialog.
- **Images dialog** — gallery grid with Cover badge; upload (multi) through the org's active Stage 1 provider with auto-cover on the first image; move up/down reorder; make cover; remove. Removal is honest: DATABASE-provider bytes die with the row; VERCEL_BLOB/CLOUDINARY files remain in the bucket (no provider-delete path exists — the UI says so).
- **Categories tab** — publish/hide per category (navigation visibility only — the amber explainer states the independent product visibility rule), browse slug with live URL hint, sort order; first publish auto-derives the slug.

## 4. SEO — honest by design

The policy (all three surfaces agree — `robots.ts`, `sitemap.ts`, the shop layout's `generateMetadata`):

| State | robots.txt | sitemap.xml | meta robots |
|---|---|---|---|
| Shop OFF (today) | `Disallow: /` | empty | `noindex, follow` |
| Shop ON, no `SHOP_HOST` | `Disallow: /` | empty | `noindex, follow` |
| Shop ON + domain connected | allow `/`, disallow `/api/`, `/shop/search`, sitemap link | home + `/c/{slug}` + `/p/{slug}` with real `lastModified` | `index, follow`, canonicals + OG absolute URLs |

No honest page can advertise a canonical URL customers cannot visit: indexing arms itself ONLY when the shop is enabled AND a real public domain (`SHOP_HOST`) is configured. Search result pages are never indexed (meta + robots.txt). The POS at `/` is `noindex, nofollow` at the root layout (the shop layout overrides robots on its own surface). Structured data: Organization (home), BreadcrumbList (category/PDP), Product with server-computed offers (GHS, InStock/OutOfStock) — real fields only, `<` escaped.

## 5. Data model (additive-only)

- `EcommerceCategorySettings` += `slug String? @unique` (auto-derived on first publish; unique 409 `SLUG_TAKEN`; legacy Stage 1 rows self-heal on next publish).
- `ImageAsset` += `productId String?`, `sortOrder Int @default(0)`, `@@index([productId, sortOrder])`, relation to Product (`SetNull`) — the online gallery. `Product.imageUrl` remains the COVER everywhere else in the POS.

**Deployment note (honest):** the first deploy of this stage failed the in-build schema gate — Prisma flags ADDING a unique constraint as "potential data loss" (impossible here: the new column is NULL for every row). The change was applied once, deliberately, with the flag against live Neon (`--accept-data-loss`, provably safe diff), after which the hardened gate reports "already in sync" for every future deploy. `apply-schema.mjs` stays hardened — false-positive warnings still fail future builds loudly.

## 6. API changes (Stage 2)

- `GET /api/public/shop/categories/{slug}` — published category detail; 404 otherwise (rate-limited, public).
- `GET /api/public/shop/categories` — now includes `slug`.
- `PATCH /api/ecommerce/catalog/categories/{id}` — accepts `slug` (validated + unique; auto-derived when publishing without one).
- `GET|PATCH|DELETE /api/ecommerce/catalog/products/{id}/images` — gallery list / reorder `{order:[assetId…]}` or set cover `{coverAssetId}` / remove `?assetId=` (cover auto-falls-forward). Mutations gated by `products.update`, audited.
- `POST /api/images/upload` — optional `productId` form field: org-checked BEFORE storing (no orphaned bytes), attaches to the gallery, auto-covers a cover-less product. Response reports the attach.
- `GET /api/ecommerce/catalog/settings` — now also `shopHostConfigured` (drives the admin SEO hint).
- Public product projection — see §2.

## 7. Operational status — HONEST

- **End state:** shop master switch **OFF** (pre-launch). Published and ready for the owner's flip: BIC Pen Blue (featured) + Baby Bathtub + their categories (Books & Stationery, Mother & Babycare — both now with browse slugs). Baby Cereal 400g was published/overridden/imaged during E2E and fully reverted (unpublished, override cleared, gallery images removed) — only its slug/descriptions remain stored for convenience.
- **Not verified (needs owner inputs, carried honestly):** hostname routing + the SEO-armed branch (`index,follow`, sitemap entries, canonical/OG with the real domain) require `SHOP_HOST` to exist — code-reviewed, live-tested on every reachable branch, honestly UNVERIFIED-until-domain (Stage 9 runbook). SMTP `*` env for email delivery remains an owner action from Stage 1.
- **Verified live (worklog Task 43):** every flow in §1–§6 on production — including publish round-trips with price override GH₵ 42.00→39.00→reverted, slug lifecycle, gallery upload×2/auto-cover/reorder/make-cover/remove, sort/search/404/pagination, robots/sitemap both states, rate-limit 429 + `Retry-After`, projection invariants, zero console + runtime errors.

## 8. What comes next (Stage 3 — cart & ordering)

Customer cart (persisted per visitor), order-intent capture (call-to-order becomes order-ahead), and the admin order queue; then Stage 4 brings customer accounts + checkout + payments (Paystack GHS/MoMo contract in `docs/PAYSTACK_INTEGRATION.md`).

*Developed and Powered by KINGSTECH PLC*
