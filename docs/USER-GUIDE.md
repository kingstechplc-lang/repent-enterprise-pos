# User Guide

Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.

A practical guide for Repent Enterprise staff. The app opens at `/` — the sidebar on the left (or the ☰ menu on a phone) lists only the modules your role can use.

## 1. First run (setup wizard)

On an empty database the login screen becomes a **setup wizard**. Fill in: organisation name, first branch name, administrator name/email/password (min 8 characters), currency (GHS) and whether prices are tax-inclusive. The wizard creates your branches, roles, chart of accounts, tax categories, payment methods and settings in one go, then signs you in as the administrator. It only ever runs once — after that, accounts are created by an administrator in **Staff & Access Control**.

> The development database is pre-seeded with demo data and the seven demo accounts listed in the main [README](../README.md). **Change those passwords before real use.**

## 2. Logging in

Enter your **email or username** and password (the password field has a show/hide eye toggle). Five failed attempts within 15 minutes lock that account temporarily. Sessions last 12 hours; use the user menu (top right) → **Sign out** when leaving the till — signing out also clears finished offline sales from the device. The header shows your active branch (switchable if you are org-wide) and the connection status (online/offline).

**First sign-in after an administrator creates your account (or resets your password):** the app opens on an animated gate that asks you to choose a password of your own before you can continue — admin-issued starter passwords are one-time. When you set your new password, every other device signed into that account is signed out. You can also change your password anytime from the user menu → **Change password**.

**Working through internet outages:** sign in once while online and this till remembers a secure password verifier (never your password) for your account. If the internet later goes down, you can still sign in on that same device with your email/username and password — the session is marked **offline**, cash sales queue and sync automatically when connectivity returns, and the till converts itself back into a normal signed-in session the moment it can reach the server. Offline credentials live on that one device, expire after 7 days, and can be inspected or removed in **Administration → Offline & Sync → Offline sign-in**. Accounts still on their starter password must connect once and set their own before offline sign-in works for them.

## 3. Daily cashier flow (POS Terminal)

1. **Open your register** — the POS blocks selling until a register session is open. Enter the opening float (cash in the drawer). One session per cashier-shift; the session records cash/card/MoMo/bank totals as you sell.
2. **Build the sale** — tap products in the grid, or use the **search box** (name/SKU; barcode scanners type into it — scan and press Enter). Filter by category chips. Watch stock warnings; the badge shows what is really available at your branch.
3. **Attach a customer** (optional) — search by name/phone to earn loyalty points or redeem them. New customers can be created from the search dialog.
4. **Discounts & promotions** — active promotions apply automatically; manual discounts need the discount permission (large discounts need approval).
5. **Pay** — choose the payment method(s). **Split payments** are supported: e.g. part cash, part mobile money; for cash, enter the amount tendered to see the change due. Card/MoMo require a reference number and are marked *pending verification* until reconciliation.
6. **Receipt** — an 80 mm printable receipt opens (Print button uses your browser's print dialog; the organisation header and footer come from Settings).
7. **Park & retrieve** — the pause button parks the current cart (with an optional reference like the customer's name) so you can serve the next shopper; the parked list resumes it with one tap.
8. **Close the register (cash-up)** — at shift end: Registers & Cash-up → close session. Count the drawer and enter the **counted cash**. The system computes **expected cash = opening float + cash sales − cash refunds + pay-ins − pay-outs** and shows the variance; managers get notified of any variance (critical above GH₵ 50). Pay-outs (e.g. buying change, petty cash) are recorded as cash movements and posted as expenses.

**Offline:** if the connection drops, the header shows offline and you may complete **cash sales** only — they queue on the device and sync automatically when you are back online (Administration → Offline & Sync shows the queue). Card/MoMo are blocked offline because they need online verification.

## 4. Returns & refunds (cashier with refund permission / manager)

Find the sale by receipt code or customer (Returns & Exchanges → search, or from Sales History). Choose quantities per line (the **All** button takes the maximum returnable), the condition (Good/Damaged/Expired) and whether to restock. The refund preview is proportional. Refunds over **GH₵ 200 need approval** (managers); credit notes require the sale to have a customer. Good stock returns to the shelf (into the original batch when possible); damaged/expired stock is written off. Loyalty points earned on the returned portion are reversed automatically.

## 5. Branch manager

- **Approvals** — purchase orders (you cannot approve your own), refunds over GH₵ 200, stocktake variances, stock transfers, wholesale orders over the configured limit, expenses.
- **Stock transfers** — create (from → to location), approve, dispatch, receive; each step moves stock through the ledger (transfer-out at origin, transfer-in at destination).
- **Stocktakes** — start a count (full or cycle) at a location, enter physical counts, save, submit for review; approving posts the variance as STOCKTAKE movements.
- **Reconciliation** — Registers & Cash-up sessions with variances; Offline & Sync conflicts (resolve with a note); Audit Logs for who did what.

## 6. Inventory officer

- **Products & Categories** — two-level category tree; products with cost/retail/wholesale prices, reorder levels, batch tracking, tax category, and dedicated **book details** (ISBN, author, publisher…) and **mother & baby details** (age range, stage tag). SKUs cannot change once the product has sales; products with stock on hand cannot be deactivated until the stock is transferred or written off.
- **Inventory & Stock** — per-location stock levels with status badges (OK/LOW/OUT against reorder level), the full movement ledger (who/when/why/reference), **adjustments** (SET or DELTA, reason required) and **write-offs** (reason + damaged flag; posts a write-off journal).
- **Batches & Expiry** — cards summarise active / expiring ≤ 30 days / expired / quarantined. Expired batches cannot be sold — write them off. Quarantine suspect batches with a reason; release them when cleared.

## 7. Warehouse staff

**Purchases & Receiving** — create POs (search products, live totals), submit; a different person approves. Receiving records quantities (up to 5% overage tolerated per line), creates/finds batches for batch-tracked items (with expiry), updates stock at the receiving location and posts the goods-receipt journal; the PO status rolls forward automatically. **Warehouses & Locations** manage the central warehouse's bays (receiving, storage, picking, dispatch). **Transfers** move stock between warehouse and branches. **Wholesale orders** are picked, packed and dispatched from here.

## 8. Wholesale rep

1. **Wholesale Customers** — business accounts with price list, credit limit and terms.
2. **Price Lists & Breaks** — per-product unit prices with quantity breaks (e.g. 10+ units cheaper); a preview shows what a given quantity would cost. The server always resolves the price — reps cannot invent discounts.
3. **Wholesale Orders** — create the order (prices resolve automatically), submit → approve → pick → pack → dispatch (stock leaves the warehouse) → deliver (record proof of delivery) → **invoice** (credit terms tracked) → **payment** (allocated FIFO against open invoices). Credit limits are enforced while credit sales are enabled.

## 9. Accountant

- **Expenses** — submit with category/amount/attachment note; approval and payment post the journals.
- **Accounting** — chart of accounts (22 seeded accounts); manual journals (must balance — the system rejects unbalanced entries) with **reversal** instead of deletion; reports: **trial balance** (must always balance), **profit & loss** (net already after COGS), **general ledger** per account with running balance.
- **Reports & Analytics** — sales summaries, by product/category/cashier/payment method, inventory valuation at cost, expiring stock, slow movers; CSV export for external accountants.
- Every sale, return, receipt, supplier payment, customer payment, expense, write-off and loyalty issue is already journalled automatically — the accountant's job is review, adjustment and reporting, not data entry.

## 10. Mother & Baby journey & consent

Enroll a customer in **Customers → journey** only after taking **explicit consent** (JOURNEY; separate consents exist for MARKETING and REMINDERS). Record the stage (Antenatal → Postnatal → Infant care → Toddler & family) and, only if you hold the sensitive-data permission, the expected delivery date and baby details — **cashiers never see those fields**; the system returns them blank and logs every sensitive view. Opting out revokes consent and archives the journey. The journey powers stage-appropriate product visibility and reminders — it is a retail programme, not medical advice.

## 11. Role permission matrix (default roles)

Permissions are fine-grained (75 in the catalog); the table shows the highlights. Super Admin holds everything. Custom roles can be composed in **Staff & Access Control → Roles**.

| Capability | Super Admin | Branch Manager | Cashier | Inventory Officer | Warehouse Manager | Wholesale Rep | Accountant |
|---|---|---|---|---|---|---|---|
| Dashboard | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| POS / create sales | ✅ | ✅ | ✅ | — | — | — | — |
| Sales history / returns view | ✅ | ✅ | ✅ | — | — | — | ✅ |
| Process refunds (approve > GH₵ 200) | ✅ | ✅ | — | — | — | — | — |
| Registers open/close · reconcile | ✅ | ✅ | ✅ (own) | — | — | — | reconcile |
| Products / categories manage | ✅ | ✅ | view | ✅ | view | view | — |
| Inventory view / adjust / count | ✅ | ✅ | — | ✅ | view/count | view | — |
| Transfers create/approve/dispatch/receive | ✅ | ✅ | — | create/dispatch/receive | create/dispatch/receive | — | — |
| Batches & expiry manage | ✅ | ✅ | — | ✅ | ✅ | — | — |
| Warehouses manage / receiving | ✅ | view | — | view | ✅ | view | — |
| Purchase orders create / approve | ✅ | ✅ | — | ✅ / — | ✅ / — | — | view |
| Suppliers manage / payments | ✅ | ✅ | — | ✅ / — | — | — | view / ✅ |
| Wholesale customers / orders / fulfil | ✅ | view | — | — | view / fulfil | ✅ | view |
| Price lists manage | ✅ | — | — | — | — | view | — |
| Invoices & credit / credit limits | ✅ | — | — | — | — | view | ✅ |
| Customers manage · sensitive data | ✅ | ✅ / ✅ | view | view | — | ✅ / — | — |
| Loyalty manage · journey manage | ✅ | ✅ | — | — | — | — | — |
| Promotions & bundles | ✅ | ✅ | — | — | — | — | — |
| Expenses submit / approve & pay | ✅ | ✅ | — | — | — | — | ✅ |
| Accounting view / manual journals | ✅ | — | — | — | — | — | ✅ |
| Reports view (export) | ✅ (✅) | ✅ (✅) | — | ✅ (—) | ✅ (—) | ✅ (—) | ✅ (✅) |
| Branches / staff / roles manage | ✅ | view / view | — | — | — | — | — |
| Notifications / audit view | ✅ | ✅ | — | — | ✅ | ✅ | ✅ / ✅ |
| Settings / integrations / sync conflicts | ✅ | — | — | — | — | — | — |

*(“view” = read-only; “—” = no access. Server-enforced, not just hidden.)*

## 12. The online shop & the newest modules (Tasks 53–62 additions)

The e-commerce stages added modules and levers beyond the original role guide above — a full summary of every module from the owner's point of view lives in [OWNER-HANDBOOK.md](OWNER-HANDBOOK.md) (the Stage 10 handover pack). Quick pointers:

- **Online shop** (Administration → Online Shop): thirteen tabs — Orders (confirm/ready/complete/cancel with full audit + SMS), Parcels (barcode/QR labels + print ledger), Returns (customer return requests), Overview (shop numbers), Products & Categories (publishing), Bundles, Flash Sales (countdown windows + sale prices), Delivery (zones & fees), Coupons, Reviews (moderation), Homepage (hero + announcement copy) and **Support** (the WhatsApp click-to-chat contacts + prefilled message). Customers have their own portal: account page with lifetime stats, in-app notification bell with openable links, receipt reprints, and self-cancellation of their **PENDING** unpaid orders.
- **Marketing → Promotions & Bundles**: promotions that apply at the POS and (storewide scope) automatically on the online shop; bundles sell at one price with per-component stock depletion.
- **Finance → Purchase Credits**: the physical shops' credit system — admin-only account approval, per-sale admin credentials at the till, INV-series receivables with aging, FIFO repayments and AR journals. Only an admin approves credits, ever.
- **Notifications settings** (Administration → Settings → Notifications tab): per-event In-app/Email/SMS preferences, the customer order-SMS settings, and the **Daily Sales Digest** at your chosen Ghana time (heartbeat delivery while signed in; CRON_SECRET arms the 23:58 end-of-day sweep).
- **Administration → Go-Live Readiness**: the live launch checklist — the honest set/unset status of every key, domain and real detail still needed for a fully-armed deployment, each with its exact steps.
- **Reports & Analytics**: every report filters Online shop vs In-store (POS); exports include the branded PDF (logo, KPIs, the selected chart, insights) and CSV for accountants.

---

*Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.*
