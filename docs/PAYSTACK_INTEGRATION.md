# Paystack Payment Gateway Integration — REPENT ENTERPRISE

**Repent Enterprise POS & Retail Management System — Developed and Powered by KINGSTECH PLC.**

This document is the operational guide for the Paystack integration that powers
online card and Mobile Money collection at the POS (GHS):

| Channel | Method at the POS | Paystack API used |
|---|---|---|
| MTN MoMo | Cashier selects **MTN** + customer phone → approval prompt pushed to the phone | `POST /charge` (`mobile_money.provider = "mtn"`) |
| Telecel Cash | Cashier selects **Telecel** + customer phone | `POST /charge` (`mobile_money.provider = "vod"`) |
| AirtelTigo Money | Cashier selects **AirtelTigo** + customer phone | `POST /charge` (`mobile_money.provider = "atl"`) |
| Visa / Mastercard / Bank | **Card / Bank** → hosted Paystack checkout page, auto-return to the POS | `POST /transaction/initialize` |

> **OPERATIONAL STATUS — READ THIS FIRST**
> The integration is **fully implemented but NOT yet operational for live collection**:
> 1. Sandbox tests have **not** been run (no test credentials were available at implementation time).
> 2. Production credentials are **not yet configured** on the deployment (all `PAYSTACK_*` variables are empty — the system honestly reports `PAYSTACK_NOT_CONFIGURED` everywhere).
> 3. The live webhook is **not yet registered** or verified.
> 4. A controlled live payment has **not** yet been performed.
>
> Do not accept gateway payments until the **Testing** section below has been executed and signed off with real credentials. Cash, bank transfer and *manually recorded* MoMo/card payments are completely unaffected and remain the supported payment paths in the meantime.

---

## 1. Architecture & Security Model (what is enforced by code)

- **Server-side only.** All Paystack calls run in Next.js API routes under
  `/api/payments/paystack/*`. The secret key never reaches the browser bundle.
  The frontend only ever learns `configured: true/false` (plus the public key).
- **Trusted amounts.** A gateway payment is ALWAYS priced from the
  server-created sale record (`GatewayPayment.amount = Sale.total`, integer
  pesewas — Paystack's smallest GHS unit, so the conversion is exact integer
  arithmetic with no floating point anywhere). The browser never submits an
  amount for online collection.
- **Pending sale → verified completion.** Choosing an online payment first
  creates a `PENDING_PAYMENT` sale (no stock movement, no journals). The sale
  completes — stock deduction, payment row, register totals, loyalty earn,
  double-entry accounting — ONLY inside `finalizeGatewaySale`, in ONE database
  transaction, guarded by an atomic `pending/processing → successful` claim.
  Duplicate webhooks, double polls and racing requests can never double-complete
  a sale, duplicate a payment, or move stock twice.
- **Webhook = trigger, not truth.** `charge.success` from Paystack never
  completes a sale by itself: every event is re-verified against
  `GET /transaction/verify/:reference`, and the verified **reference, amount
  (pesewas), currency (GHS) and status** must all match the recorded attempt
  before anything completes. Amount/currency mismatches mark the attempt
  `failed`, raise a `CRITICAL` notification for manual review, and never
  complete the sale.
- **Signature enforcement.** The webhook endpoint reads the RAW body and
  validates `x-paystack-signature` as HMAC-SHA512 keyed with
  `PAYSTACK_WEBHOOK_SECRET` (when set) or the secret key (Paystack's default),
  compared timing-safely. Invalid or missing signatures → `401` + audit entry.
- **Payment states:** `pending`, `processing`, `successful`, `failed`,
  `cancelled` (cashier/void), `expired` (30-minute TTL), `reversed`
  (provider chargeback/reversal). Provider statuses (`pay_offline`, `ongoing`,
  `abandoned`, …) are recorded but never used directly as our state.
- **Refunds are provider-confirmed only.** A refund request records
  `pending` and is only marked `processed` when Paystack confirms it — via the
  `refund.processed` webhook or a provider status check. The initiation
  response is never treated as a completed refund.
- **Manual ≠ gateway.** Manually recorded MoMo, card and bank payments remain
  `PENDING_VERIFICATION` with no gateway link; gateway-verified payments carry
  `SalePayment.gatewayPaymentId` and are labelled `Paystack ✓` on receipts,
  and never confused with manual entries.
- **Recovery.** Pending-payment recovery never depends on the webhook:
  POS polling, the hosted-checkout return (`?payref=…`), per-row re-verification
  and the **Reconcile pending** sweep in *Sales → Online Payments* all verify
  with Paystack and complete/recover sales independently. Network failures
  reaching Paystack never map to a payment failure — the attempt stays pending
  for the next check.

## 2. Endpoints

| Endpoint | Auth | Purpose |
|---|---|---|
| `GET /api/payments/paystack/config` | session (`pos.access`) | Configuration status + MoMo networks (safe for frontend) |
| `POST /api/payments/paystack/prepare` | `sales.create` | Creates the `PENDING_PAYMENT` sale with server-side pricing (idempotent via `clientRef`) |
| `POST /api/payments/paystack/initialize` | `sales.create` | Starts a charge (MoMo provider + phone) or hosted checkout; unique reference per attempt |
| `GET /api/payments/paystack/status/{reference}` | `sales.create` | Server-side verification & state sync; returns the full receipt payload on completion |
| `POST /api/payments/paystack/cancel` | `sales.create` | Cancels an attempt and/or voids the unpaid sale (retry stays possible until void) |
| `GET /api/payments/paystack/pending` | `sales.create` | POS tray: pending `PENDING_PAYMENT` sales at the branch |
| `GET /api/payments/paystack/admin` | `payments.gateway.view` | Administration list + KPIs + per-payment reconciliation data |
| `POST /api/payments/paystack/admin` | `payments.gateway.manage` | Re-verify one payment with Paystack; refresh pending refunds |
| `POST /api/payments/paystack/reconcile` | `payments.gateway.manage` | Reconciliation sweep over live attempts (delayed-webhook recovery) |
| `POST /api/payments/paystack/refund` | `payments.gateway.manage` | Initiate a full/partial refund (recorded pending) |
| `PATCH /api/payments/paystack/refund` | `payments.gateway.manage` | Check a refund's provider status (may confirm `processed`) |
| `POST /api/payments/paystack/webhook` | **HMAC signature** | Paystack events; raw-body HMAC-SHA512 validation, idempotent, re-verified |

**Online-shop endpoints (e-commerce Stage 5, same state machine — see
`docs/ECOMMERCE-STAGE5-PAYMENTS.md`):**

| Endpoint | Auth | Purpose |
|---|---|---|
| `POST /api/public/shop/payment` | payment token OR shop session | Start/resume the **hosted checkout** attempt for a customer's order (server-priced `itemsTotal`; one live attempt per order; plain form → 303 to the hosted page). DB rate limit 6 / 10 min per IP. |
| `GET /api/public/shop/payment?o=…&pt=…` | payment token OR shop session | Status poll for the thank-you page island; real Paystack verifications throttled to 1 / 5 s per attempt. DB rate limit 180 / 10 min per IP. |

The shop deliberately uses **hosted checkout only** — the direct MoMo charge
API stays cashier-mediated (a public endpoint must never become a push-prompt
cannon). Shop attempts share the same `GatewayPayment` table, webhook,
reconciler and Online Payments administration as POS attempts; a verified shop
payment auto-confirms the order (payment-status-driven fulfilment).

Permissions: `payments.gateway.view` (see Online Payments) and
`payments.gateway.manage` (refund/reconcile) — granted to SUPER_ADMIN and
BRANCH_MANAGER by default; cashiers operate the flow with `sales.create`.

Audit trail: `payment.gateway.initiated`, `payment.gateway.initiation_failed`,
`payment.gateway.completed`, `payment.gateway.shop_initiated`,
`payment.gateway.shop_completed` (online-shop attempts),
`payment.gateway.webhook_processed`,
`payment.gateway.webhook_duplicate`, `payment.gateway.webhook_invalid_signature`,
`payment.gateway.cancelled`, `payment.gateway.refund_initiated`,
`payment.gateway.refund_processed/failed`, `payment.gateway.reconciled`,
`payment.gateway.admin_reverified`, `payment.gateway.amount_mismatch`,
`sale.voided_pending_payment` — all visible in Administration → Audit Logs
(entity type `GatewayPayment`).

## 3. Merchant Onboarding (requirements)

1. Register a **Paystack Ghana** business account at https://paystack.com/signup
   (business: Repent Enterprise, GHS).
2. Provide Paystack's KYC requirements: Certificate of Incorporation,
   GHANA card of directors, proof of business address/utility bill, bank or MoMo
   settlement account details, business description.
3. Complete KYC and get the account **live-enabled** (test mode works
   immediately, live mode needs approval).
4. In **Settings → API Keys & Webhooks**: copy the **Test Secret Key** and
   **Test Public Key** first; later the **Live Secret Key / Live Public Key**.
5. Decide the **webhook signing key**: by default Paystack signs webhooks with
   your secret key; if you set a dedicated webhook secret in the dashboard,
   record it too.

## 4. Test & Live Key Configuration

Use the **test keys first** (they start with `sk_test_` / `pk_test_`).
In test mode Paystack simulates MTN/Telecel/AirtelTigo approvals and provides
test card numbers (`4084 0840 8408 4081` etc.) — see
https://paystack.com/docs/v2/payments/test-payments. Real customer funds are
NEVER used in test mode.

Placeholders (never commit real credentials):

```
PAYSTACK_SECRET_KEY=
NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY=
PAYSTACK_WEBHOOK_SECRET=
```

## 5. Webhook Registration

Register in the Paystack dashboard (**Settings → API Keys & Webhooks → Webhooks**):

```
https://repent-enterprise-pos.vercel.app/api/payments/paystack/webhook
```

Enable at least: **Charge success**, **Charge failed**, **Refund pending**,
**Refund processed**, **Refund failed** (charge reversal events are included in
the charge family). Paystack retries on non-2xx responses — the endpoint returns
`200` for verifiably-processed/ignored events and `500` for transient failures so
retries happen naturally.

Verify the live webhook after configuration: `Developed procedure` — send the
test event from the dashboard and check Administration → Audit Logs for
`payment.gateway.webhook_processed` (or `..._invalid_signature` if the signing
secret is wrong — that error is the fastest diagnosis of a key mismatch).

## 6. Vercel Environment Variable Setup

Project: `repent-enterprise-pos` (https://repent-enterprise-pos.vercel.app).

Either the dashboard (Settings → Environment Variables) or the CLI:

```bash
vercel env add PAYSTACK_SECRET_KEY production preview
vercel env add NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY production preview
vercel env add PAYSTACK_WEBHOOK_SECRET production preview   # if a dedicated webhook secret is set
vercel env pull .env.local   # optional: for local runs against the real gateway
```

Mark `PAYSTACK_SECRET_KEY` and `PAYSTACK_WEBHOOK_SECRET` as **Sensitive**. Only
`NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY` is non-sensitive (it is public by design).
Redeploy after changing environment variables (Production → Deployments →
Redeploy) — env changes do not apply to existing deployments.

## 7. Production Deployment

The app deploys itself from GitHub `main` on every push (Vercel auto-deploy).
The gateway requires **no build changes** — after the credentials above are set:

1. Push (or redeploy) and confirm the deployment is READY.
2. Sign in and check **Administration → Integrations**: the Paystack card must
   show **CONFIGURED**.
3. Check **Sales → Online Payments**: the amber "not configured" banner must
   be gone.
4. Open the POS: the **Pay online — Paystack (verified)** tiles appear in the
   payment dialog.

## 8. Testing (execute with test credentials — REQUIRED before going live)

All scenarios must pass in **test mode** on the production URL (the POS itself
cannot be meaningfully tested without the production database). Log in as a
cashier with an open register session.

| # | Scenario | How | Expected |
|---|---|---|---|
| 1 | MTN MoMo success | POS → Pay → Mobile Money → MTN + phone → use Paystack's test approval flow | `processing` → `successful`; receipt prints; sale `COMPLETED`; stock deducted once |
| 2 | Telecel success | Same with **Telecel** | same as #1 |
| 3 | AirtelTigo success | Same with **AirtelTigo** | same as #1 |
| 4 | Card checkout success | POS → Pay → Card / Bank → Paystack test card | Redirect back (`?payref=…`) → server-verified result dialog + receipt |
| 5 | Failed payment | Cause a provider-side failure (wrong CVV on test card) | Attempt `failed`; sale stays `PENDING_PAYMENT`; Retry/void offered |
| 6 | Cancelled payment | While waiting, click **Cancel payment** | Attempt `cancelled`; sale stays unpaid and retryable |
| 7 | Pending payment | Start a MoMo request and simply wait | Stays `processing`; after 30 min TTL the reconciler closes it `expired` |
| 8 | Delayed webhook | Block/miss the webhook; click **Check status** or run **Reconcile pending** | Sale completes from the verify API alone |
| 9 | Duplicate webhook | Re-deliver a `charge.success` (Paystack retries) | Second delivery counted as duplicate (`webhook_duplicate` audit); NO double completion |
| 10 | Invalid webhook signature | `curl -X POST .../webhook -d '{}'` with no/wrong `x-paystack-signature` | `401` + `webhook_invalid_signature` audit |
| 11 | Amount mismatch | Forge/internal test: provider-verified amount ≠ sale total (simulate via test harness only) | Attempt `failed` + `AMOUNT_MISMATCH`, CRITICAL notification, sale NOT completed |
| 12 | Currency mismatch | Provider reports non-GHS | `CURRENCY_MISMATCH` → attempt `failed`, sale NOT completed |
| 13 | Duplicate payment reference | Two identical `charge.success` for the same reference | Exactly-once claim; second is a no-op |
| 14 | Network failure during checkout | Cut internet mid-initialization | Honest error; attempt marked failed **only if the provider rejected it** — unreachable providers keep the attempt pending; sale stays unpaid |
| 15 | Verification after return | Card checkout, close the tab, return later to `/?payref=REF` | Server-side verify completes the sale; receipt offered |
| 16 | Sale completion & inventory | Any success path | Stock deducted exactly once (check the product's movement ledger) |
| 17 | Refund | Online Payments → successful payment → Refund → then Check | Refund `pending` until Paystack confirms; then `processed` + notification |

Sign off each row with the tester's initials and date. **Only after all 17
pass** (plus the live checklist below) may gateway payments be considered
operational.

### Going-live checklist (controlled live test)

1. Swap in the **live keys** (`sk_live_…` / `pk_live_…`) in Vercel env vars;
   redeploy; confirm Integrations shows CONFIGURED.
2. Register/confirm the live webhook URL and send a live test event.
3. Perform ONE controlled live GHS payment (smallest amount, business-owned MoMo
   account), verify sale completion + stock deduction + receipt + settlement on
   the Paystack dashboard.
4. Perform one controlled live refund end-to-end and confirm the provider
   confirms it `processed`.
5. Record the live test in the worklog with references.

## 9. Payment Reconciliation

- **Daily**: run *Sales → Online Payments → Reconcile pending* at open and
  close. It re-verifies every live attempt against Paystack: delayed webhooks
  recover (pending sales auto-complete), stale attempts close as expired.
- Compare the module's *Collected today* KPI with Paystack's dashboard
  (Transactions → filter today). Every `successful` row must have a Paystack
  transaction with the same reference and amount.
- Attention flags the system raises by itself: `AMOUNT_MISMATCH` /
  `CURRENCY_MISMATCH` attempts (CRITICAL notification), `SALE_NOT_PENDING_ON_SUCCESS`
  (manual race), and `reversed` attempts (chargebacks) — all require manual
  review in Online Payments.
- The register cash-up already separates MoMo/card/bank totals; gateway amounts
  are included in those totals exactly like manual ones (but always
  `CONFIRMED`, never `PENDING_VERIFICATION`).

## 10. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| POS shows no online tiles | Gateway not configured / browser cached config probe | Set keys, redeploy, reload the POS |
| `503 PAYSTACK_NOT_CONFIGURED` on initialize | Keys missing in the deployment's environment | Vercel env vars (production), redeploy |
| Webhook 401 in Paystack's delivery logs | Signing secret mismatch | Confirm whether a dedicated webhook secret is set; ensure `PAYSTACK_WEBHOOK_SECRET` matches (or is empty so the secret key is used) |
| Webhook 500 in delivery logs | Transient DB/provider issue | Paystack auto-retries; run Reconcile pending to recover |
| MoMo prompt never arrives | Wrong network for the phone prefix, provider outage, or the customer's line is not MoMo-enabled | Check the selected network; POS rejects prefix/network mismatches up front; retry |
| Sale stuck `PENDING_PAYMENT` | Webhook delayed/missed | **Reconcile pending** (or per-row **Re-verify**) completes or closes it |
| Payment succeeded but sale not completed (`SALE_NOT_PENDING_ON_SUCCESS`) | The pending sale was voided/completed by hand while money arrived | Review in Online Payments; refund via Paystack if the goods were not delivered |
| Refund shows `pending` for long | Paystack processes refunds to the original channel; MoMo refunds can take longer than cards | **Check** button queries Paystack's refund status; only provider confirmation flips it to `processed` |

## 11. Known Limitations

1. **Loyalty redemption is not offered on gateway-paid sales** (earn still
   works). Redeeming points against an online-collected total would need
   partial-amount gateway charges; use a manual method for redemptions.
2. **Split payments are not offered online**: a gateway attempt always covers
   the entire remaining total (safest for verification). Cash may still be
   combined with manual MoMo/card as before.
3. **No stock reservation** between prepare and verification: the sale only
   deducts stock at verified completion. If stock ran out meanwhile, the sale
   still completes (money was taken) with negative stock, and a WARNING
   notification is raised for inventory review.
4. **Attempt TTL is 30 minutes** (configurable in `src/lib/payments/gateway.ts`).
   Paystack's own abandonment may occur earlier; the reconciler reconciles the two.
5. **Only one live attempt per sale** at a time — cancel it before starting a
   different channel (prevents double-charging a customer for one sale).
6. The hosted-checkout callback requires the cashier to return to the same
   browser (standard for a POS terminal). The sale is recoverable from the
   pending tray on any other terminal at the same branch.
7. Refunds are gateway-level records. Restocking/returns of goods still go
   through Returns & Exchanges; a gateway refund alone does not restock items.

---

*REPENT ENTERPRISE — POS & Retail Management System · Developed and Powered by
KINGSTECH PLC.*
