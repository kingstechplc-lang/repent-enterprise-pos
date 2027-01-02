# Owner's Handbook — Repent Enterprise

This handbook is your Stage 10 handover pack. Repent Enterprise runs on a complete POS & retail management system — the tills in your physical shops, your inventory and warehouse, the wholesale trade counter, your online shop, and your double-entry accounts — all in one application, built for Ghana (money in GHS, time in Africa/Accra). It was developed and is powered by **KINGSTECH PLC**, and it is running live today at **https://repent-enterprise-pos.vercel.app**. This handbook covers what you, the owner, need day-to-day: how to sign in and find your way around, what every module does for you, the short list of actions only you can do to finish go-live, your daily/weekly/monthly rhythms, the rules that protect your money and your customers' data, and where everything lives. Nothing here is invented — every statement comes from the system's own records, and where something is not yet configured, this handbook says so plainly.

---

## 1. Signing in & the lay of the land

- The app opens at `/`. On a laptop or desktop the modules sit in the **left sidebar**; on a phone they are behind the **☰ menu**. You only see the modules your role permits — and those permissions are enforced by the server, not just hidden from view.
- Sign in with your **email or username** and password (the production administrator account is `admin@repententerprise.com`). **Sessions last 12 hours** — use the user menu (top right) → **Sign out** when you leave the till; signing out also clears finished offline sales from that device.
- **Five failed sign-in attempts within 15 minutes** temporarily lock that account. This protects your business from password guessing.
- **Every password you issue is a starter password.** When you create a staff account (or reset a password), the staff member cannot get past a full-screen gate at their next sign-in until they have chosen a password of their own — so no one ever works under a password the boss knows. The staff list shows a "must set own password" badge until they have. You can also change your own password anytime from the user menu → **Change password** (it asks for your current one and signs every other device out).
- **Staff usernames:** each account can carry a short username (lowercase, no spaces) — e.g. `abena` — that staff can type instead of their email. Set it in the staff account dialog; it is optional and every account still works by email.
- **Offline sign-in (new):** when someone signs in while online, the till saves a secure password verifier (never the password) for them on that device. If the internet goes down, those staff can still sign in on that same till — the session is marked offline, cash sales queue as always, and the till automatically re-authenticates with the server (and syncs) the moment connectivity returns. Tickets are device-bound, expire after 7 days without an online sign-in, are refused for accounts still on a starter password, and can be inspected or removed in **Offline & Sync → Offline sign-in** — remove a ticket if a device leaves your control. A password reset or deactivation takes effect on that device as soon as it reconnects.
- If any account from the original demo seed is still active, reset its password too, and make sure every real staff member has their own account and role.
- The **header** always shows your **active branch** (switchable if your account is org-wide) and the **online/offline connection status** — so you can tell at a glance which shop's books you are looking at and whether the till is connected.

## 2. The module map (your levers)

These are the exact modules in the sidebar today (the label is what you see on screen). One honest sentence each on what it does **for you**:

| Group | Module | What it does for you |
|---|---|---|
| Overview | Dashboard | Today at a glance — takings, sales trends, low stock and today's activity for your branch or shop, including an "Outreach in the Field" card when your outreach teams are out selling. |
| Sales | POS Terminal | The till. Cashiers scan or tap products, take split payments (e.g. part cash, part mobile money), park carts for busy moments, and print 80 mm receipts. Selling is blocked until a register session is open. |
| Sales | Outreach & Field Sales | Run your outreach supply service: plan a trip, load stock, record what is sold, returned or damaged in the field, then reconcile the trip when the team comes back. |
| Sales | Sales History | Every receipt ever printed, searchable by receipt code or customer, with reprints. |
| Sales | Receipt Print Center | The print queue for receipts and labels; paper width follows the till's setting in Settings → Devices. |
| Sales | Returns & Exchanges | Refunds and exchanges with a proportional refund preview; refunds over GH₵ 200 need a manager's approval, and credit notes are recorded properly. |
| Sales | Registers & Cash-up | Each shift's money: open the till with a float, close it with the counted cash, and see the expected-vs-counted variance (managers are notified; critical above GH₵ 50). Pay-ins and pay-outs are recorded and posted as expenses. |
| Sales | Online Payments | The gateway money desk for Paystack card & mobile-money collection: the pending tray, the "Reconcile pending" sweep and refunds. It arms the moment your Paystack keys are set; until then it shows the honest "not configured" boundary. |
| Inventory | Products & Categories | Your catalogue: two-level categories, cost/retail/wholesale prices, reorder levels, batch tracking, tax, plus dedicated book details and mother & baby details. |
| Inventory | Inventory & Stock | Stock per location with OK / LOW / OUT badges against reorder levels, the full who/when/why movement ledger, and adjustments and write-offs (reason always required). |
| Inventory | Batches & Expiry | Batch cards showing what is active, expiring within 30 days, expired or quarantined. Expired batches cannot be sold — write them off. |
| Inventory | Stocktaking | Full or cycle counts per location; approved variances post as stocktake movements so the books stay true. |
| Inventory | Stock Transfers | Move stock branch-to-branch or warehouse-to-branch through approve → dispatch → receive, with the ledger recording every step. |
| Warehouse | Warehouses & Locations | The central warehouse and its bays (receiving, storage, picking, dispatch). |
| Warehouse | Purchases & Receiving | Purchase orders with approval separation (nobody approves their own), and goods receiving that creates batches, updates stock and posts the journals. |
| Warehouse | Suppliers | Your supplier records and supplier payments. |
| Wholesale | Wholesale Orders | The bulk-order lifecycle: submit → approve → pick → pack → dispatch → deliver → invoice → payment, with credit terms tracked on invoices. |
| Wholesale | Wholesale Customers | Business accounts with their price list, credit limit and terms. |
| Wholesale | Price Lists & Breaks | Per-product wholesale prices with quantity breaks (e.g. 10+ units cheaper). The server always resolves the price — reps cannot invent discounts. |
| Customers | Customers | Your customer book: records, contact details, consents and each customer's purchase history. |
| Customers | Mother & Baby Journey | The consent-gated retail programme (antenatal → postnatal → infant care → toddler & family). Sensitive fields (expected delivery date, baby details) are permission-gated and **every view is logged** — cashiers never see them. |
| Customers | Customer Loyalty | Points earned on purchases and redeemed at the till; points on returned goods reverse automatically. |
| Marketing | Promotions & Bundles | Percentage and fixed promotions (storewide, category or product scope) and bundles. Storewide promotions also appear on the online shop automatically and apply at online checkout. |
| Finance | Expenses | Expenses submitted, approved and paid — every step posts its journal. |
| Finance | Purchase Credits | The physical shops' credit (receivables) system — your credit accounts, aging, repayments and approvals. See §6. |
| Finance | Accounting | Your double-entry books: chart of accounts, journals that must balance (reversal instead of deletion), trial balance, profit & loss, general ledger. |
| Insights | Reports & Analytics | Every report with the Online shop vs In-store (POS) channel filter, switchable chart formats, branded PDF exports and CSV/Excel for your accountant. |
| Insights | AI Assistant | A business copilot grounded in your live numbers (sales, stock, top customers) plus a Creative Studio that generates images; conversations are saved privately to you. |
| Administration | Branches | Manage your branches (the main shop, Kasoa, and any others you open). |
| Administration | Storefronts & Shops | Manage the individual shops inside a branch — each with its own till, catalogue scope, stock and sales figures. |
| Administration | Online Shop | The online shop's control room — see the newest levers below. |
| Administration | Staff & Access Control | Create staff (email + optional username, starter password — they must set their own at first sign-in), assign roles (75 fine-grained permissions, 7 default roles), deactivate leavers, reset passwords (also re-arms the must-set-own-password gate). |
| Administration | Notifications | The notification system's controls: per-event In-app/Email/SMS switches, the customer order SMS settings, and the Daily Sales Digest (your chosen time and channels). |
| Administration | Offline & Sync | The offline queue (cash sales completed without internet), the Offline sign-in tab — who can sign in on this device through an outage, and the remove control when a device leaves your control — sync conflicts to resolve with a note, and server-sync devices. |
| Administration | Audit Logs | Who did what, and when — every consequential action is on the record. |
| Administration | Integrations | The truth panel: Paystack, SMS, WhatsApp Business and email each show CONFIGURED or NOT_CONFIGURED, listing exactly which variables are missing. |
| Administration | Go-Live Readiness | Your live launch checklist — every capability the system can arm, with its honest current state and the exact steps to finish go-live. Start here. |
| Administration | Settings | Organisation details (name, email, phone, address, custom receipt message) and tax settings (Organization tab); payment methods, loyalty and wholesale (Sales & money tab); notification delivery methods, the daily sales digest and customer order SMS (Notifications tab); per-till devices — printers, scanners, paper width (Devices tab); offline policy and image storage (Data & policies tab).  |

### The newest levers in detail (exact locations)

- **Online Shop** (Administration → Online Shop) — thirteen tabs: **Orders** (confirm, ready, complete or cancel online orders, each transition on the record), **Parcels** (packaging station: create parcels, pack, dispatch, print barcode/QR labels — an A4 two-copy sheet with a cut line, or a thermal strip; a reprint ledger keeps count), **Returns** (the queue of customers' online return requests — resolve with a customer-visible note; goods re-enter stock only through the inspected POS returns flow), **Overview** (the shop's numbers: orders, demand vs completed revenue, top products, coupon usage), **Products** and **Categories** (what is published to the storefront), **Bundles** (publish multi-item deals at one price, e.g. "Study Starter Pack" style offers), **Flash Sales** (create time windows with per-product sale prices; countdowns and red discount ribbons appear across the storefront; pause or end anytime), **Delivery** (your delivery zones and fees — customers see their area's rate up front), **Coupons** (codes with caps, windows and honest atomic redemption), **Reviews** (the moderation queue — reviews are OFF until you switch them on), **Homepage** (your hero title, announcement strip and featured section copy), and **Support** (your WhatsApp click-to-chat contacts and prefilled message — see §3, item 6).
- **Notifications** (Administration → **Settings → Notifications**) — the **Delivery Methods** card gives you a per-event In-app / Email / SMS switch for each notification event (low stock, out of stock, announcements, new online orders, review submissions, return requests, and more); email goes to a list of recipients you manage (up to 20 addresses), SMS to up to 10 Ghana-normalised numbers. The **Customer Order SMS** card controls what the shop texts *customers* at every order step (placed / confirmed / ready / completed / cancelled) — master switch, per-event toggles, and a test send. The **Daily Sales Digest** card schedules your sales summary: choose the time (Ghana time; it is currently on at 20:30) and whether to receive it by SMS and/or email; the summary row is always recorded in the notifications list, and "Send today's digest now" exists for impatient days (honestly refused if today's already went out).
- **Purchase Credits** (Finance → Purchase Credits) — KPI row (outstanding / overdue / open invoices / customers), the credit accounts table, "Give credit approval" over any customer, a per-account ledger (aging chips, open invoices with their origin receipt codes, per-sale approvals with the approver's name, repayments), admin-gated "Set credit terms" (limit and days; a limit of 0 closes the account), finance-gated "Record repayment", a **Repayments** feed tab, and a **How it works** tab that restates the principles in §6.
- **Reports & Analytics** (Insights → Reports & Analytics) — the five sales reports (sales summary, by product, by category, payments mix, customer analytics) all carry the **channel filter: All channels / In-store (POS) / Online shop**, with side-by-side merged columns in the All view and channel-split visuals. Each report has a **chart-format switcher** (trend, bars, histogram, pie/donut, ranked bars) that remembers your choice. Exports: **branded PDF** (your logo in the brand band, a KEY FIGURES grid, *the chart you selected*, key insights, then the results table), plus **CSV**, branded **Excel (.xlsx)**, **Print** and **JSON**. CSV needs no credentials and is the one to hand your accountant.
- **Registers & Cash-up** (Sales → Registers & Cash-up) — every shift records its float, cash/card/MoMo/bank totals, pay-ins and pay-outs; at close you enter the counted cash and the system computes **expected cash = opening float + cash sales − cash refunds + pay-ins − pay-outs**, showing the variance and notifying managers (critical above GH₵ 50).
- **Print Center & parcels** (Sales → Receipt Print Center; Online Shop → Parcels) — reprints and labels in one place; online orders get parcel codes in a `PCL` series with a barcode and QR you can scan straight into the Parcels search box; label printers follow the paper width configured in Settings → Devices.

## 3. Go-live: the owner's action list

The system is live and the shop is trading, but a short list of actions can only be done by you — each one arms a capability that is already built and honestly waiting. Until each is done, the system tells the truth: nothing pretends to work before its keys exist. **Check Administration → Go-Live Readiness first** — it is the live launch checklist for this entire list, reading the deployment's real state (set/unset, never the secret values) with the exact steps for each item; the Integrations module shows the per-provider variable detail for items 1–3, the Notifications module shows the honest SMTP/SMS/CRON_SECRET statuses on its cards, and Sales → Online Payments shows the Paystack boundary.

How to set any of these: open your Vercel project (`repent-enterprise-pos`) → **Settings → Environment Variables** → add the variable(s) → **Redeploy** (environment changes never apply to a running deployment on their own).

### 1. Paystack live keys — arms verified online card & mobile-money collection

- **Variables:** `PAYSTACK_SECRET_KEY` (secret — never expose it) + `NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY` (safe for the browser). Optional: `PAYSTACK_WEBHOOK_SECRET` if you set a dedicated webhook signing secret in Paystack.
- **Where to get them:** your Paystack Ghana dashboard → **Settings → API Keys & Webhooks**. First register the business with Paystack (https://paystack.com/signup — business: Repent Enterprise, GHS) and complete their KYC (certificate of incorporation, directors' Ghana cards, proof of business address, settlement account). **Test mode works immediately; live mode needs Paystack's approval** of the business.
- **The honest difference:** test keys start with `sk_test_` / `pk_test_` — Paystack simulates the approvals (including test cards and simulated MoMo prompts) and **real customer money is never moved**. Live keys start with `sk_live_` / `pk_live_` — they charge real money and settle to your account. Use test keys first, always.
- **What it arms:** verified online payment collection at the POS (MTN MoMo, Telecel Cash, AirtelTigo Money, Visa/Mastercard) and the online shop's hosted checkout; a verified payment auto-completes the sale (or auto-confirms the online order); the Sales → Online Payments reconciliation desk. Until the keys are set, everything honestly answers `PAYSTACK_NOT_CONFIGURED`, cash and manually-recorded MoMo/card/bank payments (with reference, pending verification) keep working, and the online shop runs on cash-on-delivery/collection.
- **Required before going live:** run the documented 17-case test matrix with the **test** keys, then the going-live checklist (swap live keys, register the webhook — `https://repent-enterprise-pos.vercel.app/api/payments/paystack/webhook` — one controlled live payment and one controlled live refund). The full procedure is in `docs/PAYSTACK_INTEGRATION.md`.

### 2. SMS gateway keys — arms customer and staff text messages

- **Variables:** `SMS_API_KEY` (your SMS provider's API key) + `SMS_SENDER_ID` (your registered sender name — max 11 characters for most Ghanaian providers). Optional: `SMS_API_URL` to point at a different gateway that speaks the same API shape (the default adapter is the Arkesel v2 API, e.g. `https://sms.arkesel.com/api/v2/sendsms`).
- **What it arms:** (a) **customer order lifecycle SMS** — the shop texts the customer at placed / confirmed / ready / completed / cancelled, managed by you in Settings → Notifications → Customer Order SMS; (b) **admin SMS notifications** — any notification event you switch to SMS, to up to 10 recipients; (c) the **Daily Sales Digest by SMS**.
- **Until set:** every attempt reports `NOT_CONFIGURED`, nothing is sent — and every attempt is still recorded in the audit log with its honest outcome. After setting the keys, use the **test send** on the Customer Order SMS card to prove deliverability.

### 3. SMTP email variables — arms email notifications

- **Variables:** `SMTP_HOST`, `SMTP_PORT` (587 for STARTTLS, or 465 for implicit TLS), `SMTP_USER`, `SMTP_PASS`. Optional: `SMTP_FROM` (the From address — defaults to `SMTP_USER`) and `SMTP_SECURE` (`true` forces implicit TLS, e.g. on port 465). Gmail/Google Workspace: enable 2FA and use an **App Password** with `smtp.gmail.com`, port 587.
- **What it arms:** the **Email** column of every notification event (low stock, out of stock, announcements, new online orders, review submissions, return requests…, to your list of up to 20 recipients), plus the **email push of the Daily Sales Digest**. Test it with "Send test notification" — it reports exactly what each channel did (`SENT`, `FAILED` with the error, `NOT_CONFIGURED`, or `NO_RECIPIENTS`).

### 4. CRON_SECRET — arms the end-of-day digest safety net

- **Variable:** `CRON_SECRET` — set it to any long random secret.
- **What it arms:** the once-a-day server sweep at **23:58 UTC** (Ghana is UTC+0, so 23:58 Ghana time) that guarantees the **Daily Sales Digest** is delivered even on days when nobody signed in. Until it is set, the sweep endpoint honestly answers "not configured" and does nothing — the **in-app heartbeat still delivers the digest while you (or any staff) are signed in**, and only one digest per organisation per day is ever sent. (The schedule lives in the Vercel project's cron configuration; the secret is how the system knows the call is genuine.)

### 5. Your domain — connect repententerprise.com (the website, the shop, the staff entrance)

- **You already own the domain.** REPENT ENTERPRISE secured `repententerprise.com`; this section is the one-time connection that puts your own address on everything public. The recommended layout (each piece optional, but this is the cleanest story):
  - **`repententerprise.com`** — the public **website** (landing page, blog, newsletter). Env: `SITE_HOST`.
  - **`shop.repententerprise.com`** — the **online shop**. Env: `SHOP_HOST`.
  - **`pos.repententerprise.com`** (optional) — a memorable **staff entrance**. Env: `POS_HOST`; unset, the website's "Staff sign-in" points at the deployment's vercel.app production address automatically.
- **What to do (about 10 minutes):**
  1. Vercel project → **Settings → Domains** → add `repententerprise.com`; also add `www.repententerprise.com` and accept Vercel's redirect between the two (recommended: apex primary, www redirects to it). Add `shop.repententerprise.com` too (and `pos.repententerprise.com` if you want it).
  2. At your registrar, create the DNS records Vercel shows you: **A record `@` → `76.76.21.21`**, **CNAME `www` → `cname.vercel-dns.com`**, **CNAME `shop` → `cname.vercel-dns.com`**. The https padlock is issued automatically once DNS verifies (usually minutes to a few hours).
  3. Vercel project → **Settings → Environment Variables** → set `SITE_HOST=repententerprise.com` and `SHOP_HOST=shop.repententerprise.com` (bare hosts — no `https://`, no trailing slash) for **Production + Preview**. (`POS_HOST` optional, same way.)
  4. **Redeploy** (Deployments → latest → Redeploy) — the host routing reads the env at build time.
- **What it arms:** the website answers at `https://repententerprise.com/` with clean URLs (`/blog/…`, `/pages/…` — no `/site` prefix), the shop at `https://shop.repententerprise.com/` (clean `/p/product-name` links), robots.txt and the sitemap flip from the honest pre-domain state (disallow-everything) to your published pages, share cards carry the branded address, the website's Shop Online buttons go straight to the shop domain, and email **unsubscribe links** carry `https://repententerprise.com/…` instead of a per-deployment vercel.app address.
- **Safety nets built in:** a `www.` visitor always gets the same website even if a redirect is missing (the POS admin can never leak onto a public www address), each env accepts a comma-separated host list (first entry = the canonical one), and unknown hosts keep getting exactly what they got before.
- **Today, without it:** everything still works — the website at `https://repent-enterprise-pos.vercel.app/site`, the shop at `/shop`, honest links that just carry the path prefixes.
- **Email on your domain (optional, separate):** for `orders@repententerprise.com`-style addresses, set up a mailbox provider (Zoho Mail, Google Workspace…) — that adds **MX records** at the registrar and does not affect the website records above. The app's email channel then sends through that mailbox via the SMTP settings (see §3).
- **Track it live:** Administration → **Go-Live Readiness → Domain & search** shows the website domain, the shop domain and the staff entrance as separate checks that flip to *ready* as you complete the steps.

### 6. WhatsApp support lines — replace the test numbers

- **Where:** Administration → Online Shop → **Support** tab.
- **What to do:** the shop currently shows a floating WhatsApp click-to-chat button using **TEST numbers that must be replaced with your real line(s)**: `233544209390` (labelled "Sales desk") and `233201234567` (labelled "Madam Akos"). Edit the contacts to your real WhatsApp numbers in international digits (8–15 digits, the wa.me format), set the **prefilled message** customers land with (a per-contact override is available too), keep the master switch on, and use the live "Test link" on each row to try it yourself. Enabling requires at least one active contact — the button never shows when the switch is off or the list is empty.
- **What it arms:** customers get instant help, and the system already hands them here — e.g. when a customer can no longer self-cancel a confirmed order, the message points them to "call or WhatsApp us".

### 7. Organisation details in Settings

- **Where:** Administration → **Settings → Organization**: your real **phone** and **address** (plus organisation email and your custom receipt message).
- **Why:** these details surface where customers and papers see them — on **receipts** (the organisation header/footer on every till receipt), on the **branded PDF reports** (brand band with your logo), and on the **storefront** (the homepage service cards show the real org phone and the live delivery-rate minimum drawn from your delivery zones). While the placeholder details stand, that is exactly what your customers see.

**The honest bottom line:** the shop works today — cash-on-delivery and collection orders flow end-to-end, tills sell, books balance. Each action above upgrades one capability; nothing anywhere pretends to be configured when it is not.

## 4. Daily routine (the 10-minute owner rhythm)

**Morning**

1. Sign in and check the **notification bell** — overnight online orders (each also appears in Online Shop → Orders), low/out-of-stock alerts, return and review queues, credit-sale approvals and any announcements.
2. **Online Shop → Orders:** confirm the new overnight orders. Each confirmation notifies the customer (in-app immediately; by SMS once the gateway keys are set) and moves the order toward fulfilment. Remember: every placement **already reserves the stock** — a PENDING order holds its items for 48 hours (configurable) before it honestly auto-expires and releases the stock.
3. Skim the **Dashboard** for yesterday's takings and today's start.

**At the till (your cashiers, but worth knowing):** open the register with the opening float → sell → at shift end close the register with the **counted cash**. The system computes expected cash and flags the variance; managers are notified, critical above **GH₵ 50**.

**Evening**

1. **Registers & Cash-up:** review the day's variances from the shifts.
2. Check the **Daily Sales Digest** lands at your chosen time (currently 20:30 Ghana time) — in-store, returns, online and combined, as at that moment.
3. **Finance → Purchase Credits:** review the aging; call overdue credit customers; record any repayments that came in.

**Honest notes on online orders:** stock is reserved automatically at placement; customers can cancel **only while PENDING and unpaid** — once confirmed, cancellation needs staff (or the WhatsApp line), and a paid order never self-cancels because refunds are a staff money action.

## 5. Weekly & monthly routines

**Weekly**

- **Purchase Credits review** (Finance → Purchase Credits): work the aging buckets, call the overdue accounts, and **record repayments** — each repayment settles the **oldest invoices first (FIFO)**, and partial repayments are fully supported.
- **Low-stock review** (Inventory → Inventory & Stock): the OK / LOW / OUT badges against reorder levels tell you what to reorder; low/out-of-stock alerts also fire automatically as you sell.
- **Returns queues:** in-store returns (Sales → Returns & Exchanges) and online return requests (Online Shop → Returns) — resolve each with the customer-visible note.
- **Promotions and flash windows** (Marketing → Promotions & Bundles; Online Shop → Flash Sales): edit, pause or end anything whose window has passed its usefulness; storewide POS promotions automatically show on the online shop too.
- **Expiring batches** (Inventory → Batches & Expiry): the expiring-within-30-days cards; expired batches cannot be sold — write them off.

**Monthly**

- **Reports & Analytics:** export **CSV** (and the branded **PDF** if you want the visuals) for your accountant. The books are already written — every sale, return, receipt, payment, expense and write-off posts its journal automatically — and the **trial balance always balances**.
- **Stocktake:** run a cycle count (Inventory → Stocktaking) on part of the shop each month so the whole business is counted over a rotation.
- **Staff review:** skim **Audit Logs** for who did what — approvals, refunds, adjustments, credit approvals.
- **Backup check:** see §8 — confirm the database's backup state in the Neon console.

## 6. Purchase credits — the rules that protect your money

The physical-shop credit system runs on five principles, stated in the product itself (Finance → Purchase Credits → How it works) and enforced by the server:

1. **Only you can open a credit account.** A credit account exists only when an admin (you) sets the customer's **limit** and **terms**. Setting the limit to 0 closes the account — the till can no longer sell to them on credit.
2. **Every single credit sale needs YOUR email and password at the till.** The cashier attaches the customer, the credit tile shows the live "available / owes / terms" position, and the admin-approval block takes your own credentials — re-verified by the server on every sale. **The cashier never holds credit power.**
3. **Every fulfilment is on the record.** Each credit sale raises an invoice in the INV series, records the approver, posts the receivable to the accounts (credit money is never counted as drawer cash), and sends you a "Credit sale approved at the till" notification. The customer's receipt shows the invoice number, the **balance due** and the repay-by date.
4. **Overdue never hides.** Aging buckets and red overdue flags appear everywhere the account is shown — in the accounts table, the ledger and the KPIs.
5. **Repayments settle the oldest invoices first (FIFO).** Record a repayment and the system allocates it against the oldest open invoices, rolls their statuses (paid / partly paid), posts the clearing journal, and shows the allocation in the Repayments feed.

If a credit sale refuses, it is telling the truth with its own message: no approved credit account (CREDIT_NOT_APPROVED), amount beyond the limit (CREDIT_LIMIT_EXCEEDED — with the live numbers), or wrong approver credentials (CREDIT_APPROVAL_INVALID). Credit sales are also honestly blocked when the till is offline.

## 7. Your data & your customers' privacy

The system enforces the launch requirements of Ghana's Data Protection Act, 2012 (Act 843) that were identified in the Stage 8 security pass — verified live:

- **A plain-language privacy notice** at `/shop/privacy`, linked from the shop footer and the registration page: what is collected and why, cookies (only the cart token and session), transactional vs marketing SMS, retention (including the honest statement that order records are retained for accounting), and customers' rights including complaint to the Data Protection Commission.
- **Self-service account deletion** on the customer's account page: typed-confirmation, hard delete — sessions, saved addresses and consent records cascade away and every sign-in dies instantly, while placed orders survive on their immutable snapshots (accounting retention, stated plainly), and the email is truly freed.
- **Marketing consent is separate and never pre-ticked.** Registration records an explicit yes/no in a consent ledger — the explicit *no* is recorded too, as evidence. Transactional order SMS is a different, announced purpose. Journey enrolment (JOURNEY) and reminders (REMINDERS) are separate consents again.
- **Sensitive data is permission-gated and every view is logged.** The Mother & Baby journey's sensitive fields (expected delivery date, baby details) are only visible with the sensitive-data permission; cashiers never see them, and the system records each sensitive view.

**What remains yours to do:** registration of the business with the Data Protection Commission is recommended (the privacy notice says so); and only ever send marketing to customers who consented — the consent ledger is your evidence.

## 8. Backups & restore

- **The database is Neon PostgreSQL** (the pooled endpoint runs the app; the direct endpoint runs migrations). Neon provides the platform's automatic backups — **verify your plan's retention window in the Neon console**, because this handbook will not guess it: the repository's deployment docs deliberately do not pin Neon's backup retention, and your plan's window is the truth.
- **Restore outline:** sign in to the Neon console → your project → restore (a point-in-time restore of the branch). **Contact KINGSTECH PLC for a guided restore** — a restore over live data should never be improvised.
- **Never delete the financial record.** The journal tables and the audit log *are* the business's financial record — they must never be dropped or trimmed. The deployment documentation says this explicitly, and the system's own design agrees: journals are reversed, never deleted.
- The optional **local branch deployment** (a shop-server replica, `docs/LOCAL_DEPLOYMENT.md`) carries its own documented `pg_dump` backup/restore procedure if you ever adopt it.

## 9. Troubleshooting quick table

| Symptom | First check | Why / where |
|---|---|---|
| "SMS not arriving" (customers or you) | Administration → Integrations | The SMS provider shows NOT_CONFIGURED until `SMS_API_KEY` + `SMS_SENDER_ID` are set — nothing is sent, nothing is faked; attempts are audit-logged with the honest reason. |
| Customer says the order/product link looks broken | Is `SHOP_HOST` set? | Without the shop domain, links honestly run through the `/shop` path on the vercel.app address (e.g. `…vercel.app/shop/p/…`). Setting the domain gives clean links. |
| The digest was missing on a day nobody signed in | Is `CRON_SECRET` set? | The 23:58 sweep cannot run without it; the in-app heartbeat only delivers while someone is signed in. Set the secret, redeploy. |
| Receipts print at the wrong width | Settings → Devices (paper width) | Each till has its own device configuration — the Print Center and labels follow it. |
| A till is blocked from selling | Registers & Cash-up | The POS blocks selling until a register session is open — open the register with a float first. |
| "Cannot sell on credit" | Three honest possibilities | No approved credit account (CREDIT_NOT_APPROVED), amount beyond the limit (CREDIT_LIMIT_EXCEEDED), or the approver's email/password was wrong (CREDIT_APPROVAL_INVALID — check you are entering YOUR admin credentials). |
| Email test says FAILED with an auth (535) error | `SMTP_USER` / `SMTP_PASS` | Gmail needs an App Password (with 2FA enabled). See the full table in `docs/NOTIFICATIONS.md`. |
| Email test says FAILED with a timeout | SMTP port/provider | Try port 465 with `SMTP_SECURE=true`. |

## 10. Where everything lives

| What | Where | Notes |
|---|---|---|
| The code and all documentation (including this handbook) | GitHub (private): `kingstechplc-lang/repent-enterprise-pos` | Every push to `main` auto-deploys. The `docs/` folder holds the staff User Guide, deployment recipe, integrations, notifications, Paystack onboarding and every e-commerce stage record. |
| The running app | Vercel project: `repent-enterprise-pos` → https://repent-enterprise-pos.vercel.app | Deployments, **environment variables** (Settings → Environment Variables), your **domain** (Settings → Domains) and the daily cron schedule live here. |
| The database | Neon (PostgreSQL) | Backups and restore via the Neon console (§8). |
| Support | **KINGSTECH PLC** | Developed and powered by KINGSTECH PLC — contact them for restores, upgrades and anything this handbook does not cover. |

Companion reading for your team: `docs/USER-GUIDE.md` (the staff guide — roles, the POS flow, the permissions matrix) and the deeper docs named above.

---

*Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.*
