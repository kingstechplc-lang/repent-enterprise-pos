# E-Commerce Stage 3 — Cart + Order-Intent + Admin Order Queue

**Scope (audit roadmap Stage 3, delivered):** customer cart (guest, persisted per visitor), order-intent capture (call-to-order becomes order-ahead), and the admin order queue. Customer accounts, online checkout and payments remain Stage 4–5 (`docs/PAYSTACK_INTEGRATION.md`); delivery zones/rates remain Stage 6.

*Developed and Powered by KINGSTECH PLC*

## 1. What was delivered

### A. Guest cart (server-side, cookie-scoped)

- **`ShopCart` / `ShopCartItem`** (additive schema): a cart is identified by an opaque random 32-byte-hex token in an **httpOnly** cookie (`shop_cart`, SameSite=Lax, Secure in production, 90 days). The browser never sends item data or prices — every read re-joins the lines against the live published catalog and recomputes prices + totals server-side (integer pesewas; `override ?? retailPrice` — the same single source of truth as the catalog).
- **Limits:** 50 lines/cart, quantity clamped 1–999 per line (update to 0 removes the line).
- **Honest unavailability:** a line whose product was unpublished, deactivated or went out of stock while in the cart is kept but flagged `available:false` — shown struck-through on the cart page, excluded from the total, and **blocks order placement** (409 `UNAVAILABLE_ITEMS` lists the slugs) until removed.
- **Stale-cart pruning:** carts untouched for 90 days are deleted opportunistically when a new cart is minted (indexed `updatedAt`; no cron).
- **JS-off by construction:** every cart mutation is a plain `<form method="post">` that posts urlencoded to `/api/public/shop/cart` and receives a **303 PRG redirect** to the cart page. With JavaScript on, the same islands fetch JSON instead (`router.refresh()` re-renders the server components — badge + totals). `Set-Cookie` rides both response types.

### B. Order-intent capture (placement)

- **`ShopOrder` / `ShopOrderItem` / `ShopOrderEvent`** (additive schema). An order is an INTENT: no stock reservation (Stage 4), no online payment (Stage 4–5). Staff call to confirm, prepare, and take payment.
- **Server-authoritative placement** (`placeOrderFromCart`, transactional): lines re-validated against the live published catalog, **prices recomputed server-side and SNAPSHOTTED** onto the lines (later price changes or product deletion never rewrite history; `productId` is `SetNull` on items). Atomic numbering via the existing offline-safe `nextCode` (`CODE_PREFIX.shopOrder` → key `SHOPORDER`). **Task 48 upgrade:** the cloud hub now mints merchant-unique `{ORGCODE}-ORD{seq}-{year}` numbers (e.g. `REP-ORD000013-2026` — org code derived from the organization name, sequence continuing the same counter, placement year appended) so an order number is unmistakably THIS business's and cannot be guessed generically. Old orders keep their `ORD-000001` / branch `ORD-TMA-000001` forms forever; every lookup surface accepts all three shapes.
- **Validation** (server-side, mirrored with honest messages): name 2–120, phone shape 7–20 (`[0-9+()\s-]`), email shape optional, **delivery requires an address** (10–500 chars), note ≤ 500.
- **Fulfilment:** `PICKUP` or `DELIVERY`. Delivery FEES are not invented here — the honest contract is "quoted when we confirm your order by phone" (zone rates arrive in Stage 6). The order total is the items total, server-computed.
- **Clears the cart** on success; the customer lands on a thank-you page showing ONLY the order number (no personal data — there is no customer session until Stage 4; number shape-checked, no enumeration oracle for details).
- **`NEW_ORDER` notification** (Stage 1 registry, in-app by default): dispatched via `after()` — the customer's response is never delayed by notification delivery. Body carries the real number, item count, GHS total and fulfilment mode; `link: '#ecommerce'`. Admins can additionally enable Email per-event in Administration → Notifications → Delivery Methods (honest SMTP statuses apply).
- **Placement is audited** (`ecommerce.order.placed`, entity `ShopOrder`).

### C. Admin order queue (#/ecommerce → Orders)

- New tab (first position, icon ClipboardList) in the Online Shop module: status filter chips (All/Pending/Confirmed/Ready/Completed/Cancelled), search (number / customer name / phone), server-paginated table (order number + placed time, customer + phone, fulfilment badge, items, GHS total, status badge).
- **Detail dialog:** customer contact (tap-to-call phone), address when delivery, customer note, the **item snapshot table** with items total, and the **timeline** (PLACED event by the customer + every staff transition with the acting user and note).
- **State machine (strict, server-enforced):** `PENDING → CONFIRMED → READY → COMPLETED`, or `→ CANCELLED` from any live state — **cancellation requires a reason** (3–300 chars) recorded on the order. Terminal states accept no transitions; `NO_CHANGE` and `INVALID_TRANSITION` are honest 400s.
- Every transition writes a `ShopOrderEvent` + audit log (`ecommerce.order.status` with from/to).
- **RBAC:** `ecommerce.orders.view` (queue + detail) and `ecommerce.orders.manage` (transitions) — grantable per role in Staff → role editor; SUPER_ADMIN bypass. Note: the module's nav item gates on `ecommerce.catalog.view`, so grant orders-only staff that permission as well until the Stage 4 nav composition refinement.

### D. Storefront pages

- **`/shop/cart`** — server-rendered from the cookie cart: line images, per-unit prices, qty forms (PRG islands), remove/clear, unavailable-line honesty, summary with items total, "Place order →" (only when every line is purchasable). Always `noindex`.
- **`/shop/checkout`** — the placement form (contact + fulfilment radios + address + note) beside the server-rendered order summary. Blocked honestly when the cart is empty/unavailable. JS-off failures bounce back with an `?err=` banner; JS-on shows inline errors.
- **`/shop/thanks`** — order-number confirmation only ("we'll call the number you gave"). Always `noindex`.
- **Header:** every shop page now carries a **Cart link with a live count badge** (server-computed from the httpOnly cookie; unavailable lines never inflate it).
- **PDP:** `Add to cart` (qty stepper island) is the primary conversion when in stock; call-to-order remains the secondary honest path when the org phone exists. Out-of-stock shows the honest disabled state.
- **Robots:** `/shop/cart`, `/shop/checkout`, `/shop/thanks` (and their clean future-domain forms) are `Disallow`ed in robots.txt and `noindex` on the page — personal/transitory pages never enter the index. Sitemap unchanged (product/category pages only).

## 2. Security invariants (Stage 0 audit §17)

- Public surfaces expose ONLY storefront-safe fields; the browser sends slugs + quantities and contact details — never ids it shouldn't know, never prices.
- Prices/totals are ALWAYS server-computed; order lines are snapshotted server-side at placement.
- The cart cookie is httpOnly + opaque; tokens are never guessable and are org-checked on every access.
- Out-of-stock/unpublished lines cannot be ordered (409 with the honest list).
- **DB-backed public-mutation limits** (the Stage 1 promise kept): `PublicAction` ledger rows counted in a window per bucket+IP — **`public.shop.cart` 60/5 min, `public.shop.order` 5/10 min** (env-tunable `PUBLIC_CART_RATE_LIMIT_MAX` / `PUBLIC_ORDER_RATE_LIMIT_MAX`); expired rows pruned on every check. These budgets hold across ALL serverless instances, unlike the in-memory read limiter (`public.shop.cart.read` 120/min in its own bucket — reads are idempotent and cheap). 429 responses carry `retryAfterSeconds`.
- Admin endpoints enforce `ecommerce.orders.view` / `ecommerce.orders.manage` + org scoping; every mutation is audited.

## 3. API contract

| Endpoint | Auth | Notes |
|---|---|---|
| `GET /api/public/shop/cart` | none (cookie) | `{ cart: { lines, itemCount, itemsTotal, unavailableCount } }`; empty when shop disabled |
| `POST /api/public/shop/cart` | none (cookie) | `{action:'add'\|'update'\|'remove'\|'clear', slug?, quantity?}`; JSON → updated cart; urlencoded → 303 PRG |
| `POST /api/public/shop/orders` | none (cookie) | placement from the server-side cart; JSON → `{order}`; urlencoded → 303 to thanks/checkout |
| `GET /api/ecommerce/orders` | `orders.view` | `?status&q&page&pageSize` |
| `GET /api/ecommerce/orders/{id}` | `orders.view` | full detail incl. items + events |
| `PATCH /api/ecommerce/orders/{id}` | `orders.manage` | `{status, note?, cancelReason?}` (state machine) |

Errors: `400 VALIDATION_ERROR / CART_EMPTY / CART_FULL / INVALID_STATUS / NO_CHANGE / INVALID_TRANSITION / CANCEL_REASON_REQUIRED`, `403 SHOP_DISABLED`, `404 PRODUCT_NOT_FOUND / PRODUCT_NOT_IN_CART / ORDER_NOT_FOUND`, `409 UNAVAILABLE_ITEMS`, `429 RATE_LIMITED` (details.retryAfterSeconds).

## 4. Data model (additive-only; new tables — the hardened build gate applies cleanly)

`ShopCart` (token `@unique`, org index), `ShopCartItem` (`@@unique([cartId, productId])`, cascade), `ShopOrder` (`number @unique`, `[orgId,status,createdAt]`, `[orgId,createdAt]`), `ShopOrderItem` (snapshots, `product SetNull`), `ShopOrderEvent` (timeline, `user SetNull`), `PublicAction` (`[bucket,key,createdAt]`, org-less like LoginAttempt — infrastructure, pruned by window). Back-relations: Organization + Product lists, User.shopOrderEvents.

## 5. Operational status — HONEST

- End state (pre-launch): shop master switch stays as the owner set it; the queue is live and audited on production.
- **Not in Stage 3 (honestly):** no stock reservation at placement (Stage 4's reservation TTL work); no online payment (Stage 4–5; the storefront says "our team calls you to confirm" — never a fake checkout); no delivery fees (Stage 6 zones); no customer accounts or order-history self-service (Stage 4); the NEW_ORDER email path needs the owner's SMTP_* env (in-app works today).
- Rate limits: DB-backed budgets are real across instances but are abuse controls, not DDoS protection (documented since Stage 1).

## 6. What comes next (Stage 4)

Customer accounts (register/login/recovery) + addresses + order history, server-priced checkout with reservations and COD, then Stage 5 Paystack payments (GHS/MoMo contract in `docs/PAYSTACK_INTEGRATION.md`).

*Developed and Powered by KINGSTECH PLC*
