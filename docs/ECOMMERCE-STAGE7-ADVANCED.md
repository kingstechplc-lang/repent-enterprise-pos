# E-commerce Stage 7 — Advanced (coupons, homepage content, reviews, online returns, analytics)

*Developed and Powered by KINGSTECH PLC*

The Stage 0 audit roadmap's Stage 7 umbrella, delivered with the same invariants
as every stage before: **server-authoritative money (integer pesewas),
snapshotted order history, additive-only schema, honest boundaries, no mock
data.** Gate: feature E2E per item (see `worklog.md` Task 50).

## 1. Coupons (delivery-order discounts, atomic redemption)

**Admin:** Online Shop → **Coupons** (`ecommerce.catalog.view`/`manage`).

- `ShopCoupon`: org-scoped UPPERCASE code (`@@unique([orgId, code])`),
  `PERCENT` (basis points 100–9900 = 1–99%, never a free order) or `FIXED`
  (pesewas, **clamped to the items total at redemption — a coupon can never
  pay a customer to order**), optional minimum items total (`minOrderP`),
  optional start/end window, optional total usage cap, live/paused switch,
  admin note. All CRUD is audit-logged (`ecommerce.coupon.*`). A cap can never
  be edited below the redemptions already recorded.
- **Checkout:** an optional code field. *Apply* previews the discount via
  `POST /api/public/shop/coupon` — validated against the **server-computed**
  cart items total (the browser never sends an amount; DB-backed budget,
  default 20 / 5 min, so codes cannot be brute-forced). The dark summary shows
  the live `Coupon — CODE` line and the adjusted total. The plain-form
  (JS-off) path simply posts the field — placement is the authority.
- **Placement** (`placeOrderFromCart`): the code is re-validated against the
  freshly computed items total and then **claimed atomically** inside the
  placement transaction — a single conditional `UPDATE … WHERE active AND
  (maxRedemptions IS NULL OR redeemedCount < maxRedemptions)` advances
  `redeemedCount`, so two concurrent placements can never both spend the last
  redemption (the same CAS discipline as stock reservations). A code that dies
  between preview and placement gets the honest
  `COUPON_NO_LONGER_AVAILABLE` 409 and **no order is placed**.
- **Snapshots:** `ShopOrder.couponCode` + `ShopOrder.discountAmount` are
  written once at placement; `ShopCouponRedemption` (one per order,
  `orderId @unique`) is the usage ledger. Editing/deleting a coupon never
  rewrites a placed order. Deleting a coupon deletes its redemption rows
  (usage history, not order history — the order's snapshots stand).
- **Discounts apply to the ITEMS total only**, never delivery fees.

## 2. Homepage content management

**Admin:** Online Shop → **Homepage** (`ecommerce.catalog.manage`). Stored as
the `shop_home` Setting row (JSON, the established pattern):
`heroTitle`, `heroText`, `announcement`, `featuredTitle` — every field
**optional by design**: an empty field falls back to the storefront's
built-in default copy and the announcement strip disappears entirely. No
placeholder banners — only what the owner actually wrote. PUT
`/api/ecommerce/homepage`; audit `ecommerce.homepage.updated`.

## 3. Reviews (if enabled — off by default)

- **Master switch:** `ShopConfig.reviewsEnabled` (the `ecommerce` Setting
  row) via `/api/ecommerce/catalog/settings` (PATCH also carries it). The
  switch flips in **Online Shop → Reviews**; the server enforces the honest
  invariant that reviews can only be ON while the shop itself is ON. The
  public config API exposes `reviewsEnabled` so the PDP renders the section
  only when armed.
- **Submission:** `POST /api/public/shop/reviews` — session REQUIRED (guests
  cannot rate), one review per product per account (`@@unique([productId,
  customerId])`), DB-backed budget (10 / 10 min). `verifiedPurchase` is
  computed once at submission (a COMPLETED order containing the product) and
  snapshotted. Submissions land **PENDING** and never render until approved.
- **PDP:** average + count + approved reviews + the form (or "already
  reviewed" / "sign in" honest notes). The public projection still never
  exposes internal product ids — submissions and lookups go by slug.
- **Moderation:** Online Shop → **Reviews** — pending/approved/rejected
  filters, approve/reject/re-delete, audit-logged
  (`ecommerce.review.moderated`/`deleted`). Staff get a `REVIEW_SUBMITTED`
  in-app notification per submission.

## 4. Online returns (the customer-side RA flow)

- **Customer:** the order page of a **COMPLETED** order (signed-in accounts)
  gains a Returns card — tick the items coming back (quantities bounded
  server-side by what the order actually contained) + a reason →
  `POST /api/public/shop/account/returns` (session-scoped, DB budget 5 / 10
  min, at most one request per order). The request state + the staff's reply
  render on the same card.
- **Staff:** Online Shop → **Returns** (`ecommerce.orders.view`/`manage`) —
  the queue (order, customer, items, reason, payment method), with a
  resolve/reject dialog whose note is shown to the customer. Audit:
  `ecommerce.return.requested`/`resolved`/`rejected`. Staff get a
  `RETURN_REQUESTED` in-app notification.
- **HONEST settlement boundary (carried in the UI copy):** goods re-enter
  stock ONLY through the existing **inspected POS Returns flow**; refunds for
  online-paid orders stay **provider-level (Paystack)**; COD refunds settle in
  person when the goods arrive. This feature tracks the REQUEST and its
  resolution — it never restocks and never refunds by itself.

## 5. Analytics (read-only overview)

**Admin:** Online Shop → **Overview** (`ecommerce.orders.view`) —
`GET /api/ecommerce/analytics`. All-time order + status + fulfilment split;
last-30-day **placed** count and revenue (demand, cancelled excluded) vs
**completed** revenue (money that landed, via `shopOrderTotal()` — the single
payable-total source: items + snapshotted delivery fee − snapshotted coupon
discount); average completed order; top products by quantity; coupon usage.
Server-computed; the client never computes a figure.

## Money plumbing (one source of truth, extended)

`shopOrderTotal()` now subtracts the snapshotted coupon discount (clamped ≥ 0)
and every money surface derives from it automatically: Paystack attempt
amounts, customer lifecycle SMS totals (with a "Coupon X saved you GH₵ Y"
note), the NEW_ORDER staff notification, account history + order detail, the
payment panel, the admin queue/detail and the analytics overview. Old orders
(discount 0) are byte-for-byte unaffected.

## New public rate-limit budgets

`.env.example` documents `PUBLIC_COUPON_RATE_LIMIT_MAX` (20 / 5 min),
`PUBLIC_REVIEW_RATE_LIMIT_MAX` (10 / 10 min), `PUBLIC_RETURN_RATE_LIMIT_MAX`
(5 / 10 min) — all DB-backed via the PublicAction ledger.

## Schema (additive-only)

`ShopCoupon`, `ShopCouponRedemption`, `ProductReview`, `ShopReturnRequest`
(four new models) + `ShopOrder.couponCode` / `ShopOrder.discountAmount`
snapshots + Organization/Product back-relations. No existing column changed;
`prisma format` + `generate` clean.
