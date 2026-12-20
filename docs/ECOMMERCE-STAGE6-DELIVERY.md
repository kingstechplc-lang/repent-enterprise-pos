# E-Commerce Stage 6 — Delivery Zones & Rates

**Status: DELIVERED** — admin-managed delivery zones with flat per-zone fees,
applied at checkout with server-authoritative pricing, and the fee flowing
honestly through every money surface (Paystack charge, SMS, notifications,
admin queue/detail, customer history).

Developed and Powered by KINGSTECH PLC.

## 1. What shipped

### 1A. The DeliveryZone model (admin-owned business data)

`prisma/schema.prisma` → `DeliveryZone` (additive; applied automatically by the
Vercel build schema gate):

| Field | Meaning |
|---|---|
| `name` | e.g. *Adenta & Environs* — unique per org (DB `@@unique` + friendly case-insensitive API check) |
| `fee` | integer pesewas, `0` = free delivery; bounded 0 … GH₵ 5,000.00 |
| `etaText` | optional promise shown on the checkout card (*Same day*) |
| `areas` | display-only hint (comma-separated neighbourhoods) so customers recognise their area |
| `active` | hidden zones keep their data but never appear at checkout |
| `sortOrder` | lower numbers appear first on the checkout cards |

`ShopOrder` gains three **snapshot** fields written once at placement:
`deliveryZoneId` (FK, SetNull), `deliveryZoneName`, `deliveryFee`. Editing or
deleting a zone NEVER rewrites a placed order's history — the same snapshot
discipline as line prices.

### 1B. Admin management (#/ecommerce → Delivery tab)

- **List**: zone name (+ areas hint), fee (or *Free* badge), ETA, status, and
  edit/delete actions — permission `ecommerce.catalog.view` to see,
  `ecommerce.catalog.manage` to change (the same gates as the catalog tabs;
  SUPER_ADMIN has everything by default).
- **Add / edit dialog**: name, fee (GHS `MoneyInput` — pesewas under the hood),
  ETA promise, areas hint, active toggle, sort order.
- **Delete**: guarded by a confirm dialog; orders that used the zone keep
  their snapshotted name + fee forever.
- **Orders tab**: the queue's Total column now shows the payable total
  (items + fee, with an *incl. delivery* hint) and the Fulfilment column
  names the zone; the detail dialog shows the zone + fee on the Fulfilment
  card and a Delivery + Total row in the items table.
- Every write is audit-logged (`ecommerce.delivery.zone_created` /
  `zone_updated` / `zone_deleted`).

### 1C. Checkout (the customer experience)

- The checkout page loads ACTIVE zones server-side; with zones configured the
  delivery step renders **area radio cards** (name, fee, ETA, areas hint).
- The summary box shows the live **Delivery — {zone}** line and the
  **Total**; the button says *Place order — {total}*.
- **Server-authoritative** (exactly like prices): `placeOrderFromCart`
  re-validates the chosen zone (active, this org), snapshots its rate, and —
  when zones exist — REFUSES a delivery order without a zone choice with an
  honest message. The browser preview is convenience, never the truth.
- **No zones configured → the pre-Stage-6 contract stays verbatim** ("fees
  quoted when we confirm your order by phone", fee 0, no zone UI). The
  feature arms itself the moment the owner adds real zones — no deploy, no
  switch.
- JS-off (plain form) works: the zone radios are real inputs; the same public
  placement API answers with 303 PRG.

### 1D. The money flows through EVERYWHERE (one source of truth)

`shopOrderTotal()` in `src/lib/ecommerce/payments.ts` — items + snapshotted
fee — is used by:

- **Paystack attempts** (`/api/public/shop/payment`): the charge is the
  payable total; webhook verification already compares against the attempt
  amount, so verification is unaffected.
- **NEW_ORDER staff notification**: total + zone + fee named.
- **Customer order SMS** (Task 48 lifecycle texts): PLACED/CONFIRMED show the
  payable total with an *(incl. GH₵ X delivery)* note and the zone.
- **Customer account pages**: history rows + order detail show the fee line
  and the total; the payment panel amounts use the total.
- **Admin queue + detail** (see 1B).

`itemsTotal` keeps its meaning everywhere (the pure line sum) — nothing
existing broke; totals are additive.

## 2. Security & honesty rules (unchanged discipline)

- The fee is never trusted from the browser — server snapshots it at
  placement, exactly like line prices.
- Fees are integer pesewas only (no floats), bounded to GH₵ 5,000.00.
- Zone ids are validated org-scoped + active; a deleted/inactive zone id
  bounces with a clean customer-facing message.
- Public placement keeps the strict DB rate-limit budget (5 orders / 10 min).

## 3. Owner runbook (how to go live with zones)

1. Sign in to the POS → **Online Shop → Delivery → Add delivery zone**.
2. Name the area (e.g. *Adenta & Environs*), set the fee (e.g. `10.00`),
   optionally an ETA (*Same day*) and the neighbourhoods it covers.
3. Repeat per area — the cards appear at checkout in sort order, active ones
   only. Customers pick their area; the fee rides the order everywhere
   (queue, SMS, payment, history).
4. Adjust any time — snapshots keep old orders intact; changes apply to new
   orders only.

## 4. Future work (not in Stage 6, by scope decision)

- Free-delivery cart thresholds (audit §127 open question), per-zone COD
  eligibility rules, driver/trip assignment and dispatch tracking — the
  audit's broader Stage 6 umbrella. The zone + rate + snapshot foundation
  here is the base they build on.

*Developed and Powered by KINGSTECH PLC*
