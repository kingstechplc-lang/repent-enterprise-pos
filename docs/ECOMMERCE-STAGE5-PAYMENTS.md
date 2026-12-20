# E-commerce Stage 5 — Online Payments (Paystack at the shop checkout)

**Scope (audit roadmap Stage 5, delivered):** Paystack online payments for the
online shop — hosted-checkout payment at placement, payment-status-driven
fulfilment (a verified payment auto-confirms the order), the shared gateway
webhook/reconciliation and the customer receipt boundary. The POS gateway
contract (Task 40, `docs/PAYSTACK_INTEGRATION.md`) is unchanged: the shop
reuses the same verified state machine, one attempt table and one webhook.

*Developed and Powered by KINGSTECH PLC*

## 1. What was delivered

### A. Payment choice at checkout (honest, configuration-gated)

- Checkout gains **"Pay online now"** (card / Mobile Money on Paystack's
  hosted page) vs **"Pay when you collect or on delivery"** (the Stage 4 COD
  contract, default). Since **Task 47** the choice is **always visible**: the
  public config API exposes the same `onlinePayments` flag and, when the
  gateway is not configured, the online card renders **visibly disabled**
  with an honest "being set up — coming soon" note (owner-requested
  visibility; never a dead click). The placement API refuses
  `paymentMethod: 'PAYSTACK'` with an honest 503 when the keys are missing —
  the form is never the only line of defense.
- `POST /api/public/shop/orders` accepts `paymentMethod` (`COD` default);
  a PAYSTACK placement mints a **payment token** (below) and returns it ONCE
  for the thank-you URL. The NEW_ORDER staff notification now says whether
  the customer chose online payment ("confirms itself when the payment
  verifies") or COD.

### B. The payment token capability (guest payment without an account)

- `ShopOrder.paymentToken` stores ONLY the **sha256** of a random 32-byte
  token (the same at-rest pattern as staff/customer sessions and reset
  tokens). The **raw token rides the PRG redirect once** (`/shop/thanks?o=…&pt=…`)
  and unlocks exactly two actions on that one order: starting/resuming the
  hosted-checkout attempt and polling its status.
- Sequential order numbers stay unenumerable: a number without its token
  renders the generic thank-you card — no payment panel, no extra data.
  Signed-in customers don't need the token at all: **their shop session
  authorizes payment actions on their OWN orders** (customerId-scoped; anyone
  else's number is a 404, never an oracle). The account order-detail page
  hosts the same payment panel.

### C. Hosted checkout ONLY — a deliberate security decision

- The online shop uses Paystack's **hosted checkout page exclusively**
  (`POST /transaction/initialize`, channels: card, mobile_money, bank).
  All card/MoMo details are entered on Paystack's own page — this system
  never sees, stores or forwards them.
- The **direct MoMo charge API stays cashier-mediated at the POS** (session
  auth, `sales.create`). A public anonymous endpoint that can push approval
  prompts to arbitrary phone numbers would be a push-prompt cannon; the shop
  deliberately does not offer it. MoMo customers pay via the hosted page,
  which handles the phone entry + approval flow on Paystack's side.
- Amounts are ALWAYS the **server-recorded `ShopOrder.itemsTotal`** — integer
  pesewas end-to-end (Paystack's smallest GHS unit; no floating point). The
  browser never submits an amount. Zero-total orders are refused.

### D. The public payment API (DB-rate-limited, dual protocol)

| Endpoint | Budget (per IP, DB-backed) | Purpose |
|---|---|---|
| `POST /api/public/shop/payment` `{o, pt?}` | 6 / 10 min (`PUBLIC_PAYMENT_RATE_LIMIT_MAX`) | Start or resume the attempt; returns the hosted-checkout URL. **Plain form → 303 straight to Paystack (zero-JS payment).** |
| `GET /api/public/shop/payment?o=…&pt=…` | 180 / 10 min (`PUBLIC_PAYMENT_STATUS_RATE_LIMIT_MAX`) | Status poll for the panel island. Server throttles real Paystack verifications to **1 per 5 s per attempt** (`lastCheckedAt`), mirroring the POS status route. |

Guards: shop open, gateway configured, order is PAYSTACK + UNPAID +
(PENDING|CONFIRMED); **one live attempt per order** — resuming returns the
SAME hosted page, a new attempt requires the previous to be terminal; honest
409s for cancelled/completed/already-paid. The hosted page returns to the
same thank-you page with `?payref=REF`, which the page verifies ONCE
server-side on render (throttled identically) — the JS-off path recovers a
completed payment by refresh alone; JS users additionally poll.

### E. Payment-status-driven fulfilment (the shared state machine)

- `GatewayPayment` now carries an optional `shopOrderId` (`saleId`/`branchId`
  relaxed to nullable — DELIVERY shop orders have no branch by design).
  **One attempt table, one webhook, one reconciler, one Online Payments
  admin** — `syncGatewayPayment` dispatches on `shopOrderId`:
  - POS sale attempts settle through `finalizeGatewaySale` (unchanged);
  - shop attempts settle through the new **`finalizeShopOrderPayment`**.
- Every completion path re-verifies with Paystack (`verifyTransaction`):
  reference, **amount**, **currency (GHS)** and status must all match the
  recorded attempt. Amount/currency mismatches fail the attempt + raise a
  CRITICAL notification. Webhooks are triggers, never truth. Network failures
  keep attempts pending for recovery — exactly the Task 40 invariants.
- `finalizeShopOrderPayment` (exactly-once via the same atomic
  `pending/processing → successful` claim, one transaction):
  - **PENDING → CONFIRMED automatically** — the payment IS the confirmation.
    Timeline: "Payment received online — GH₵ X via Card (ref …). Order
    confirmed automatically."
  - Staff-confirmed-before-payment (phone race): status stays, `paymentStatus`
    → PAID + a timeline note.
  - **CANCELLED/COMPLETED race** (auto-expiry vs a late webhook): money was
    taken — the payment records as PAID, the attempt is flagged
    `ORDER_CANCELLED_ON_SUCCESS` / `ORDER_COMPLETED_ON_SUCCESS`, and a
    **CRITICAL notification** demands a human refund/handover decision. The
    order is never silently re-opened.
  - Stock NEVER moves here: Stage 4 reservations already hold the goods;
    COMPLETED converts them through the shared ledger exactly as before.
- **Staff guard rails** (audited transitions):
  - Cancel is **refused while a live attempt exists** (409
    `PAYMENT_ATTEMPT_ACTIVE`) — attempts die within 30 minutes (TTL) or via
    Reconcile, after which cancelling is possible again.
  - Completing a PAYSTACK order **requires the verified payment**
    (409 `PAYMENT_NOT_RECEIVED` otherwise). The complete button says
    "Complete — handed over (paid online)". COD completion still asserts
    settlement (PAID) as in Stage 4.
- The auto-expiry sweep (48 h default) is untouched and safe: attempt TTLs
  (30 min) always die first, and any webhook that wins the race lands in the
  loud CANCELLED branch above.

### F. Notifications + receipts (the honest SMTP boundary)

- New **`ORDER_PAID`** notification event (registered in the Delivery Methods
  admin UI like every event; default in-app only, deduped per payment
  reference over 12 h): "Payment received — order X … The order confirmed
  automatically; prepare it for pickup/delivery."
- **Customer receipt**: when the order has an email and **SMTP is actually
  configured**, finalize sends a best-effort receipt (amount, reference,
  method, what happens next — the KINGSTECH-branded envelope). Without
  `SMTP_*` nothing is sent and nothing pretends to be. This is the Stage 4
  carried promise ("SMTP_* for account emails — recovery + Stage 5 receipts").

### G. Admin surfaces

- **Online Shop → Orders**: the queue shows "Paid online / Awaiting payment"
  under the status badge; the detail adds a **Paystack · Paid** /
  **Awaiting online payment** badge (with paidAt), an **attempts list**
  (reference, amount, status), and per-method completion copy. Timeline
  gateway events are labelled "automatically — gateway-verified" (and the
  pre-existing auto-expiry events now read "automatic expiry" instead of
  "placed by the customer").
- **Sales → Online Payments**: shop attempts display as
  "Shop order ORD-… · customer" everywhere (list, detail, refund dialog) and
  are searchable by order number. Refunds stay gateway-level and
  provider-confirmed (Task 40 rules) — a shop refund does NOT touch order
  state; staff cancel/adjust the order separately if goods were not
  delivered. **Reconcile pending** covers shop attempts automatically (same
  table, same sweep).

## 2. Security invariants (Stage 0 audit §17, extended)

- **Capability-scoped public endpoints**: number+token (sha256-matched) or a
  shop session on the customer's OWN order. Brute-forcing the token
  (64 hex chars) is infeasible; every path is DB-rate-limited per IP.
- **No amount from the browser, ever**; amounts integer pesewas; zero totals
  refused; hosted checkout only (no card data ever transits this system).
- **Exactly-once settlement** on every path (webhook, poll, redirect,
  reconcile, admin) via the atomic claim — duplicates can never double-settle.
- Public surfaces expose only storefront-safe fields; the payment-state
  projection carries no gateway internals (authorization URLs only while an
  attempt is live).
- New endpoints join the existing robots.txt disallow for `/api`; the
  thank-you and account pages remain noindex.

## 3. Honest limits (not faked)

- **The gateway is not configured yet** (all `PAYSTACK_*` empty): the shop
  shows the full payment choice with the online card **visibly disabled**
  ("being set up — coming soon"), `POST /api/public/shop/payment` answers the
  honest 503 `PAYSTACK_NOT_CONFIGURED`, and placements with
  `paymentMethod=PAYSTACK` are refused. The full paid path requires the
  owner's test keys first (the Task 40 onboarding/testing checklist applies
  verbatim — `docs/PAYSTACK_INTEGRATION.md` §4–§8, including webhook
  registration and the 17-scenario test sign-off).
- Receipts require `SMTP_*`; without them nothing is sent (no silent
  failures, no fake successes).
- One live attempt per order for 30 minutes: a customer who abandons the
  hosted page must let the attempt expire (or ask staff to close it) before
  starting a different one.
- Refunds do not restock: a gateway refund returns money, not goods; the
  order's stock lifecycle is the reservations system (Stage 4).

## 4. What comes next (Stage 6)

Delivery zones & rates (the checkout's "fees quoted on the call" line becomes
real, priced zones). Owner actions carried: connect the shop domain
(`SHOP_HOST`) to arm SEO; set org phone/address in Settings; `SMTP_*` for
recovery emails and payment receipts; **Paystack test keys** to bring the
payment path live (then the Task 40 go-live checklist).

*Developed and Powered by KINGSTECH PLC*
