# E-Commerce — Task 54: Parcels, Labels, Receipts, Rails & Ratings

**Scope:** order parcel management with barcode/QR shipping labels, instant account
receipts for online orders, a "Recently viewed" rail, a "Top picks" rail, and product
rating aggregates surfaced storefront-wide.
Developed and Powered by KINGSTECH PLC.

---

## 1. Order parcels & packaging labels

**Model** (additive): `ShopOrderParcel` — exactly ONE parcel per order
(`orderId @unique`), org-scoped, `code @unique`.

- **Codes:** merchant-unique `{ORG}-PCL{seq}-{year}` (e.g. `REP-PCL000001-2026`),
  minted from the `SHOPPARCEL` counter by `nextShopParcelNumber` (same namespace
  discipline as Task 48's order numbers; legacy device form on tagged branches).
  The code is what BOTH the barcode AND the QR encode — scan either back into
  the Parcels search.
- **Status flow:** `CREATED → PACKED → DISPATCHED`. Cancelling the ORDER voids the
  parcel **inside the order-cancel transaction** (`voidParcelsForOrder`) — the row
  stays forever as the audit trail, never deleted.
- **Label data:** everything prints from the ORDER's snapshotted fields through
  the relation (customer name/phone, address or pickup branch, zone, item lines,
  note) — never a copy, so the label always matches the order record. No stock
  figures leave the system.
- **Honest reprint ledger:** `printedCount` + `lastPrintedAt` increment on every
  label print (`PATCH { action: 'PRINT' }`); the dialog shows "Printed N times so far".
- **One per order:** the second create honestly refuses (409); a cancelled order
  cannot be packed (409); dispatch requires packing first (409).
- **Audit:** `ecommerce.parcel.created|packed|dispatched` rows on every transition.

**Admin surfaces:**
- **Online Shop → Parcels** (new tab, `ecommerce.orders.view`): queue table
  (code, order, customer, fulfilment, status + print count), status filters,
  scan-or-type search, row → parcel dialog.
- **Order detail → Packaging:** create the parcel (optional weight grams + staff
  note), pack/dispatch actions, label dialog shortcut, honest void note when the
  order was cancelled.
- **Parcel dialog:** live label preview (CODE128 barcode via JsBarcode + QR via
  `qrcode`, same library pair as the products shelf labels), A4 sheet with TWO
  copies + cut line, or a thermal-width strip at the configured paper — both
  through the production-proven `browserPrintHtml` iframe printer.
- **Permissions:** packaging is order fulfilment — `orders.view` / `orders.manage`
  reused; no new permission rows.

**Customer surface:** the order page + the receipt show the parcel code with an
honest state ("created — being prepared / packed and sealed for you / dispatched
from our shop").

## 2. Instant account receipts (online orders)

The receipt IS the order's immutable snapshot — nothing is generated or sent
asynchronously; the moment checkout lands, the receipt renders.

- **Customer:** `/shop/account/o/{number}/receipt` — scoped to the signed-in
  customer's OWN orders (others' numbers 404, no enumeration oracle). Full A4
  receipt: org header, order number/date, customer, fulfilment, items table,
  coupon/delivery/total, payment state, parcel code, KINGSTECH credit.
  The container carries `id="report-print"` (the app-wide A4 report print
  target), so the **Print receipt** button is a plain `window.print()` and the
  browser's own Print menu (Ctrl+P) works even WITHOUT JavaScript — the global
  print stylesheet isolates the receipt on paper. "Save as PDF" works too.
  Links: account order rows ("Receipt" on every row), the order detail chip,
  and the thanks page ("receipt is ready").
- **Honesty:** COD unpaid → "Payment due on delivery/collection"; COD paid →
  "Paid at handover" (+date); Paystack → verified/pending; CANCELLED →
  "This order was cancelled — nothing is owed and nothing will be delivered."
- **Admin:** "Print receipt" in the order detail (hidden for cancelled orders)
  prints the same A4 receipt via `browserPrintHtml` — org block + footer lines +
  the permanent credit ride along.

## 3. Recently viewed (local-only trail)

- The PDP records slug views into `localStorage` (`repent-shop-recently-viewed`),
  most-recent-first, de-duplicated, capped at 10 — **purely local**: nothing is
  sent to the server (no PII, no server tracking; the privacy notice's contract
  holds).
- The rail (home + PDP, excluding the current product) fetches the REAL public
  products by slug through a new **`?slugs=` batch** on the public catalog API
  (max 20, de-duplicated, order-preserving) — so it only ever shows what the
  admin currently publishes. Renders nothing without history or JS.

## 4. Top picks (real best sellers)

`listTopPickedProducts`: units ordered on **non-cancelled online orders**
(the same honest definition as the analytics Overview), ranked by quantity,
resolved back through the public projection (still-published + active only).
Renders as a rail with a "Top pick" ribbon on home, and "Popular right now"
(excluding the current product) on the PDP. Hides when fewer than 2 sellers
exist — never fabricated popularity.

## 5. Product ratings (surfaced honestly)

The Stage 7 review system already carries `rating 1..5`; Task 54 surfaces the
aggregate storefront-wide:

- APPROVED-review average + count computed server-side in the public product
  projection (`rating: { average, count }`), **gated by the reviews master
  switch** — while OFF, nothing leaks anywhere.
- Stars render on: product cards (home, category, search), quick-view modal,
  search suggestions, and the PDP title. `RatingStars` renders NOTHING when a
  product has no aggregate — never a fake 0/5, never fabricated stars.
- The entry point stays the honest one: signed-in, one review per product per
  account, PENDING moderation (owner's queue).

## 6. API + integrity notes

- `GET/POST /api/ecommerce/parcels`, `GET/PATCH /api/ecommerce/parcels/{id}`
  (`orders.view` / `orders.manage`; zod-validated; PATCH actions `PACK`,
  `DISPATCH`, `PRINT`).
- `GET /api/public/shop/products?slugs=` — reuses the `public.shop.read`
  rate-limit budget; no new public mutation endpoints.
- Schema **additive-only** (Vercel build gate applies it): new model + relation
  fields; `nextShopParcelNumber` continues a fresh `SHOPPARCEL` counter.
- The Orders queue gains a Parcel column (code + status), and the order-detail
  payload carries the parcel + an org block for receipt printing.
