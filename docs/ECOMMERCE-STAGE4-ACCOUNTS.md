# E-commerce Stage 4 — Customer Accounts + Checkout Hardening (reservations + COD)

**Scope (audit roadmap Stage 4, delivered):** customer accounts (register/login/recovery), saved delivery addresses, customer order history (self-service), and the checkout hardening the Stage 3 doc promised — server-priced placement now RESERVES real stock and records the COD (cash-on-delivery / pay-on-pickup) contract. Paystack online payments are Stage 5 (`docs/PAYSTACK_INTEGRATION.md`); delivery zones/rates remain Stage 6.

*Developed and Powered by KINGSTECH PLC*

## 1. What was delivered

### A. Customer accounts (org-scoped, POS-separate)

- **`ShopCustomer`** (additive schema): email identity (lowercased, unique per org — the same email may be an account on different shops), scrypt password hash (the SAME KDF as staff accounts, `src/lib/auth.ts`), display name + phone for checkout prefill, `isActive` disable switch. **A shop account NEVER grants POS access**: separate table, separate cookie (`shop_session`), separate session store.
- **Sessions** (`ShopCustomerSession`): opaque 32-byte tokens stored ONLY as sha256 hashes (mirror of the staff `Session` model), 30-day cookie, httpOnly/SameSite=Lax/Secure-in-prod. Every read re-checks `customer.orgId === current org` — a cookie minted on another shop is worthless here. Logout revokes the row server-side (not just cookie clearing).
- **Registration** (`/shop/register`): name + email + phone(optional) + password (8–128, same policy as staff). Auto-sign-in on success; **past guest orders placed with the same email are CLAIMED** — the account starts with its full history. `EMAIL_TAKEN` is an honest 409 (rate-limited).
- **Login** (`/shop/login`): same honest message for unknown-email and wrong-password (no account oracle). **Per-account lockout**: 5 failures / 15 min freeze the email — counted in the `PublicAction` ledger under a **sha256 key** (`sha256:orgId:email`), so the infra table never stores personal data. Whitelisted `?next=checkout|cart` returns the customer to where they were (JS-off included — the hidden field rides the form).
- **Recovery** (`/shop/recover` + `/shop/reset?token=`): single-use 30-minute reset tokens (sha256 at rest). The request response NEVER reveals whether the email belongs to an account. **HONEST SMTP boundary** (the Stage 1 rule): with `SMTP_*` unset the page says so upfront and the API returns `EMAIL_NOT_CONFIGURED` — it never pretends an email was sent. The reset link is built from the origin the customer is browsing (works on both hosts, no env guesswork). Completing a reset **revokes every session** of the account.
- **Account self-service** (`/shop/account`, session required): order history (own orders only), saved addresses (below), profile (name/phone; email is identity and never changes), password change (verifies current password, revokes all sessions → redirect to sign-in), sign-out. The page is **100% server-rendered plain forms** (zero client JS) — every action posts urlencoded and lands back via 303 PRG with honest `?saved=` / `?err=` banners.

### B. Saved addresses

- **`ShopCustomerAddress`** (additive): label, recipient name, phone, full address text, default flag — **max 5 per customer** (app-enforced). The address TEXT is copied onto the order at placement; editing/removing a saved address never rewrites a placed order.
- Checkout (signed-in): saved addresses render as radio choices + "use a different address"; a new address can be saved for next time with one checkbox (best-effort — never fails the placement that already succeeded).
- Account page: add / remove / make-default forms.

### C. Order history (self-service)

- `/shop/account` lists the customer's orders (number, date, fulfilment, items, GHS total, status badge); `/shop/account/o/{number}` is the detail — **scoped by `customerId`**: someone else's order number simply does not exist (404, never an enumeration oracle).
- The detail shows the snapshotted items + totals, the honest timeline (**staff appear as "our team" — no staff names on the public surface**; staff notes and cancellation reasons ARE shown — the customer may ask why), the fulfilment card, and the "what happens next" steps.
- Guest→account claiming on register AND login (`@@index([orgId, customerEmail])` on `ShopOrder`): every past guest order with the same email joins the history, all statuses included (honest: cancelled orders too).

### D. Checkout hardening — RESERVATIONS

- **Real stock holds at placement** (Stage 3's documented promise kept): every tracked-stock line reserves against the chosen branch's active locations via an **atomic compare-and-set** on `InventoryBalance.reserved`:
  `UPDATE … SET reserved = reserved + take WHERE id = … AND (quantity − reserved) >= take`
  Two concurrent placements can never over-reserve (a lost CAS race re-reads the row and retries smaller). Untracked products (`trackStock=false`) never reserve, consistent with their always-available semantics.
- **`ShopReservation`** rows (additive) record exactly which balance rows are held (order → product → location → qty) — the admin order detail shows every slice (branch/location/qty).
- **PICKUP requires a branch choice** (new `ShopOrder.branchId`): the customer picks the shop at checkout (active branches only); reservation happens at THAT branch. If the branch cannot cover a line, placement fails honestly naming the items (never quantities): "Not enough stock at {branch} for: …". This is STRICTER than the org-wide catalog badge — you cannot promise stock a specific shop does not have.
- **DELIVERY reserves per product** from the active branch holding the most available (orders may span branches; staff already have the stock-transfer tooling). Honest failure when no branch can cover a line.
- **Auto-expiry**: PENDING orders older than `SHOP_RESERVATION_HOURS` (default 48, env-tunable) auto-CANCEL with a timeline reason ("Reservation expired — order … was not confirmed within 48 hours. Stock released automatically.") and release their stock. The sweep is bounded (15/scan) and runs opportunistically on the public placement path AND the admin queue list — no cron. CONFIRMED/READY orders hold their reservation until completed/cancelled (staff explicitly acted).
- **Cancellation releases** every held slice (guarded decrement: `reserved >= qty`); **COMPLETED converts** the hold into a real stock deduction through `applyStockMovement` — type `SALE`, `refType 'ShopOrder'`, FEFO batches first (the SAME ledger POS sales write to), so online completions are first-class inventory events. **Contract for staff: the online order lifecycle owns its stock — do NOT also ring the online order through POS checkout, or the stock is deducted twice.**
- Storefront availability (`In stock` badges, cart checks) shares the same `quantity − reserved` math, so reservations immediately reduce what the shop promises — no oversell while an order is in flight.

### E. COD — the honest payment contract (Stage 4)

- `ShopOrder.paymentMethod` (`COD` today; `PAYSTACK` arrives in Stage 5) + `paymentStatus` (`UNPAID` → `PAID`).
- **COMPLETED asserts settlement**: completing a COD order sets `paymentStatus = PAID` — the staff action IS the record that cash was collected at handover (button says "Complete — paid & handed over"). The admin detail shows `COD · Pay on handover` until then, `COD · Paid` after.
- Storefront copy is honest everywhere: "Pay when you collect or on delivery — no online payment yet." The thanks page adds the reservation promise ("Your items are reserved for 48 hours while we confirm").

### F. Admin refinements

- **Nav composition (Stage 3 carried item):** the Online Shop nav item now gates on `catalog.view` **OR** `orders.view` (the `NavItem.permission` type widened to an ANY-of array; `can()` handles it). Orders-only staff see ONLY the Orders queue — no Products/Categories tabs, no master-switch card (which they could not read anyway). Users with neither permission see an honest empty state.
- Order detail gains: payment badges, pickup branch, "Account customer" chip (+ account email when it differs from the snapshot), the reservation panel (slices with branch/location/qty), and the completion copy that names the settlement.
- The queue's Fulfilment column shows the pickup branch name.

## 2. Security invariants (Stage 0 audit §17, extended)

- **Org scoping is absolute** on every account read/write: the session's customer must belong to the org being served — cross-shop cookies are worthless, and every lib function re-checks ownership before touching a row.
- Public surfaces expose ONLY storefront-safe fields; the customer projection is `{id, name, email, phone}` — password hashes never leave the server. Order-history lookups are customerId-scoped (404, not 403 — no oracle).
- **No enumeration**: login says the same thing for unknown email and wrong password; recover says the same thing for known and unknown emails (only the platform-level SMTP state is revealed, which is the same for every visitor). Register reveals email-taken (accepted, rate-limited — the same trade-off as most shops).
- **Rate limits (DB-backed, cross-instance):** `public.shop.auth` — 10 / 10 min per client IP shared by register/login/recover/reset (`PUBLIC_AUTH_RATE_LIMIT_MAX`); per-account lockout 5 fails / 15 min under a **hashed key** (no personal data in the infra ledger — the `PublicAction.key` honesty rule). Order placement stays 5 / 10 min; cart writes 60 / 5 min.
- Reset tokens: single-use, 30-minute expiry, sha256 at rest, org-checked, shape-checked; using one revokes ALL sessions. Password change verifies the current password and revokes all sessions too.
- Reservations: CAS-guarded increments (no oversell under concurrency), guarded decrements on release (reserved never goes negative); public errors name ITEMS, never quantities.
- All new pages (`/shop/login|register|recover|reset|account`, `/shop/account/o/*`) are `noindex` + robots.txt-disallowed in both path forms (with and without the `/shop` segment for the future domain). Sitemap unchanged.

## 3. API contract (new endpoints)

| Endpoint | Auth | Notes |
|---|---|---|
| `POST /api/public/shop/auth/register` | none | `{name, email, phone?, password}`; JSON → `{customer}` + Set-Cookie; form → 303 `/shop/account` (or `/shop/register?err=`) |
| `POST /api/public/shop/auth/login` | none | `{email, password, next?}`; form → 303 to whitelisted `next`; lockout after 5 fails/15 min |
| `POST /api/public/shop/auth/logout` | cookie | revokes the session row; clears cookie; 303 `/shop/` |
| `POST /api/public/shop/auth/recover` | none | `{email}` → generic non-enumerating response; honest `EMAIL_NOT_CONFIGURED` (503) when SMTP unset |
| `POST /api/public/shop/auth/reset` | none | `{token, password}` → new hash + all sessions revoked; form → 303 `/shop/login?reset=1` |
| `POST /api/public/shop/account/profile` | shop session | `{name, phone}` |
| `POST /api/public/shop/account/password` | shop session | `{currentPassword, newPassword}` → all sessions revoked |
| `POST /api/public/shop/account/addresses` | shop session | `{action:add\|remove\|default, …}` (max 5) |
| `POST /api/public/shop/orders` | cookie (+ optional session) | Stage 3 contract + `branchId` (PICKUP), `addressId` (saved address), `saveAddress`; links `customerId` when signed in; reserves stock |

## 4. Honest limits (not faked)

- **Password-recovery emails cannot be sent until the owner sets `SMTP_*`** — the page and the API say so; in-app operation is unaffected. Carried owner action from Stage 3.
- Pickup availability is per-branch: an item "In stock" org-wide may be unavailable at a specific branch — placement fails honestly with that branch named. Stock that exists only in a warehouse cannot be ordered until transferred to a branch (it never could be handed over anyway).
- If a product is deleted mid-flight (while its order holds stock), completion fails honestly at the stock ledger (the balance rows died with the product) — staff cancel instead; the order's snapshot history survives.
- The auto-expiry sweep is opportunistic (placement + admin queue loads), not a cron: with zero traffic a stale PENDING order may hold stock a little longer than the TTL.

## 5. What comes next (Stage 5)

Paystack payments (GHS/MoMo contract in `docs/PAYSTACK_INTEGRATION.md`): online payment at checkout, payment-status-driven fulfilment, gateway webhooks and reconciliation. Stage 6 brings delivery zones/rates. Owner actions carried: connect the shop domain (`SHOP_HOST`) to arm SEO; set org phone/address in Settings; `SMTP_*` for account emails (recovery + Stage 5 receipts).

*Developed and Powered by KINGSTECH PLC*
