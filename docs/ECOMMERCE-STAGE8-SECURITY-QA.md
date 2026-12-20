# E-commerce Stage 8 — Full Security + QA + POS Regression + Financial Reconciliation

*Developed and Powered by KINGSTECH PLC*

The Stage 0 audit roadmap's final verification gate — **"All matrices green."**
Stage 8 is mostly a verification stage: the code-level security pass plus
production probes of every §18 matrix, with fixes for anything the pass
surfaced. The code-level pass found the §17.8 PII launch requirements
undelivered; they are delivered in this stage and re-verified live. Every
claim below is live production evidence (commit `ace51eb`, deployment
`repent-enterprise-pos.vercel.app`, 20 Dec 2026; see `worklog.md` Task 52).

## 1. §17.8 PII launch requirements (the one genuine gap — now delivered)

The Ghana Data Protection Act, 2012 (Act 843) items the audit listed as
launch requirements:

- **Storefront privacy notice** — `/shop/privacy`: plain-language, honest,
  code-verified copy (what is collected and why, cookies, transactional SMS vs
  marketing, retention, rights incl. DPC complaint). Indexed, linked from the
  shop footer AND the registration page. Server-rendered, zero client JS.
- **Customer self-service account deletion (right to erasure)** — the account
  page gains a danger zone: typed `DELETE` confirmation, then
  `POST /api/public/shop/account {action:delete}`:
  - session-gated + org-scoped (same guard as profile/password);
  - wrong confirmation bounces with an honest banner (account intact);
  - correct confirmation **hard-deletes** the account row: sessions, saved
    addresses and consent rows cascade away (every sign-in dies instantly);
    placed orders survive on their own immutable contact snapshots with
    `customerId` SetNull'd — transaction records are retained for
    accounting/VAT, stated plainly in the notice and the post-deletion
    sign-in banner;
  - the audit trail records only the internal id + reason (no PII);
  - the email is truly freed: re-registering with the same address works.
- **Purpose-limited marketing consent at registration** — an explicit,
  **never pre-ticked** checkbox, recorded in a new `ShopCustomerConsent`
  ledger (additive schema; one row per account+purpose with grant/revoke
  timestamps). The OFF choice is recorded too — the explicit refusal is the
  evidence. Transactional order SMS is unaffected (a different, announced
  purpose).

## 2. Security matrix (§18) — all green, live evidence

| Probe | Result |
|---|---|
| Unauthenticated admin APIs (`/api/ecommerce/*`, `/api/customers`, `/api/settings`, `/api/products`, `/api/reports*`, `/api/notifications`) | **401** on every real route; 404/405 on non-existent paths/methods (no oracle, no bypass) |
| Public catalog projection (`/api/public/shop/products`) | storefront-safe fields only — **no** costPrice, supplier, staff, reorder or stock figures (availability is a boolean) |
| Cross-customer order access | customer B opening A's order detail: honest *"This order does not belong to your account"* page, **zero data leaked** (no number echo, no items, no totals); the payment API scoped the same way (`ORDER_NOT_FOUND`) |
| Forged guest/payment tokens | thanks page with forged `pt`: no payment panel; payment status/initialize with forged token: honest `ORDER_NOT_FOUND` (identical response for wrong-token and no-order — no enumeration oracle) |
| Guest order page honesty | thanks page shows **only** the order number + generic reservation copy — no items/totals/personal data without a valid token or session |
| Injection probes | `<script>` payload in search: escaped (never raw in HTML); the only `dangerouslySetInnerHTML` in the shop is server-built JSON-LD with `<` escaping |
| Rate limits / login lockout | per-account lockout fires exactly on the 6th attempt after 5 failures (`429 ACCOUNT_LOCKED`, 15-min window); all public mutation buckets are DB-backed and cross-instance |
| SEO leakage | robots.txt: `Disallow: /` (pre-domain, honest); sitemap.xml empty — both flip to published-only entries once `SHOP_HOST` + master switch exist |
| PII rights (§17.8) | privacy notice + deletion + consent delivered (§1 above), all E2E-verified live |
| PWA partition | POS manifest vs shop manifest (scope `/shop`); SW v4 serves per-surface offline shells — never shop HTML for POS navigations |

**Webhooks** (Paystack): HMAC-SHA512 on the raw body with `timingSafeEqual` +
exactly-once atomic claim + provider re-verification — code-verified (unchanged
since Stage 5's E2E). The 17-case sandbox matrix remains honestly blocked on
the owner supplying test keys (`PAYSTACK_SECRET_KEY` +
`PAYSTACK_WEBHOOK_SECRET`) — a carried owner action, not a code gap.

## 3. QA matrix — all green, live evidence

- **Storefront golden path:** PDP → cart → checkout (prefilled for signed-in
  customers) → COD pickup placement → thanks with `REP-ORD000020-2026`.
- **Duplicate submission:** the cart empties at placement; replaying the same
  placement (same cart cookie) returns the honest `CART_EMPTY 400` — a replay
  is inert by construction.
- **Server-authoritative pricing:** unchanged since Stage 3 — the browser
  sends only choices (slugs/qty/zone/coupon/method), all amounts are
  recomputed server-side at placement.
- **Unpublished catalog honesty, search, guest vs registered flows:** re-run
  green (unchanged surfaces; Stage 2–4 E2Es still apply).

## 4. POS regression — all green, live evidence

| Check | Evidence |
|---|---|
| Login + RBAC surfaces | admin sign-in; all modules render with permission gates; customer/staff session separation proven (public 401s) |
| Cash sale golden path | Ruler 30cm × 1 → Cash → Exact → complete: **RCP-000037** minted (sequence intact after RCP-000036) |
| Stock integrity | Kasoa ruler **26 → 25** (exactly 1 decrement; other branches/warehouse untouched). The cancelled online order released its reservation first — no leakage between channels |
| Receipts / print queue | Print Center lists RCP-000037 (completed, GH₵ 2.00) |
| Register reconciliation | Registers & Cash-up: the open Kasoa shift renders float / cash sales / expected / variance columns correctly |
| Gateway pending tray | Online Payments renders with the honest `Paystack is not configured` boundary + Reconcile pending action |
| Console | only the two known benign Radix DialogContent aria warnings (pre-existing since Task 46); **zero errors** |

## 5. Financial reconciliation — all green, live evidence

- **Double entry:** the cash sale posts a 4-line journal entry ("POS sale
  RCP-000037 — Sale", posted, GH₵ 3.20 total) — the same 4-line pattern as
  every recent sale (RCP-36…33), engine intact.
- **Channel arithmetic:** the online Overview reconciles exactly: 20 orders
  all-time (19 + the Stage 8 probe order); the cancelled probe order is
  correctly **excluded** from placed demand (GH₵ 244.50 unchanged from
  Stage 7); 13 pickup · 7 delivery (12 + 1 pickup); status split
  (2 pending, 2 confirmed, 1 ready, 4 completed, 11 cancelled) sums to 20.
- **COD honesty:** online COD orders still settle only via staff actions; the
  cancelled probe order released its stock (verified in the admin queue +
  inventory figures) — COD never auto-completes.
- **Analytics single source:** every figure derives from `shopOrderTotal()`
  (items + snapshotted zone fee − snapshotted coupon discount), unchanged.

## 6. Honest boundaries carried (owner actions)

Paystack keys (online payment + the sandbox 17-case matrix), SMS gateway keys
(customer order updates), `SMTP_*` (email), `SHOP_HOST` (public domain +
SEO flip-on), org phone/address in Settings, DPC registration recommended in
the privacy notice. The Stage 8 code paths arm themselves the moment each
owner input arrives.

*Developed and Powered by KINGSTECH PLC*
