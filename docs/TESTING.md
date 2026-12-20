# Testing & Verification

Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.

## 1. Honest statement of method

**This build environment forbids test-code files** (no `*.test.ts`, no test runner). No test suite therefore ships with the repository, and this document does not pretend otherwise. Verification was performed by two complementary manual methods, recorded in `worklog.md` at the time each module was completed:

1. **Per-module API tests via `curl`** — scripted HTTP calls against the running dev server (`:3000`) with real session cookies for each demo role, asserting status codes, error codes (e.g. `403 FORBIDDEN`, `400 VALIDATION_ERROR`, `409 DUPLICATE`), database side effects (stock movements, journal balance, register totals) and audit rows.
2. **Browser end-to-end passes with agent-browser** — scripted headless-browser sessions per role: login, real UI interaction (creating products, receiving POs, processing returns, adjusting stock, quarantine/release of batches, mobile 390 px layout), asserting toasts, table refreshes and zero console/page errors. Screenshots were captured for key flows (e.g. `download/inv-desktop.png`, `verify-*-desktop.png`).

Additionally, **`bun run lint` (ESLint)** was kept clean for all created files, and **`tsc`** type-checking was run during development.

## 2. The ten end-to-end scenarios (spec A–J) and how each was verified

| # | Scenario | Verification performed and evidence |
|---|---|---|
| **A** | **Cash sale** | Full flow via curl and browser: register opened, cash sale completed → receipt **RCP-000001**, total 27,000 pesewas, change 3,000, COGS 22,000; stock movement −2 with `balanceAfter` 4 at the correct branch location; balanced journal; register `cashTotal` 24,000. |
| **B** | **Split payment** | Checkout with multiple payment methods accepted and journalled per-method against each clearing account; sales list shows the `paymentSummary` badge (e.g. `CASH+MOMO`); the returns path correctly computes the cash portion of `ORIGINAL_METHOD` refunds on a MoMo-only sale (cash refunded 0). |
| **C** | **Refund** | Returns **RET-000001…RET-000006** covering: partial return (qty/loyalty/register-cash effects), over-quantity rejection (`400 QTY_EXCEEDED`), the GH₵ 200 approval threshold (24,000 → `403 APPROVAL_REQUIRED`; 12,000 → success), damaged and expired conditions (DAMAGE movement + write-off journal), credit-note refund (CreditNote row + loyalty reversal 300→150 points + AR credit), and 6/6 balanced journals + 6 audit entries. |
| **D** | **Branch isolation** | Logged in as `manager@` (Main Branch only): inventory list shows only `SL-MAIN` rows, cross-branch reads → `403 BRANCH_FORBIDDEN`, `/api/branches` returns only Main; Kasoa sales invisible. Positive case: super admin sees all branches and can switch scope. |
| **E** | **Offline sale** | The offline pipeline was exercised end-to-end at its seams: POS blocks non-cash payments while offline with an explicit message; cash sale payload with a client `clientRef` is enqueued to IndexedDB; the sync engine posts to `/api/pos/checkout?offline=1`; the offline path allows negative stock and records `SyncConflict` rows for shortages; the Offline & Sync module lists the device queue and server conflicts with resolve-with-note. (A full multi-hour disconnect was not simulated in the sandbox; the queue/sync/conflict mechanics were verified directly.) |
| **F** | **Duplicate sync** | The completed checkout was **replayed with the same `clientRef`** → response `replayed: true` returning the original sale, exactly **one** sale row in the database, one stock deduction, one journal. This is the guarantee that offline retries never double-charge. |
| **G** | **Expired product** | Batch **B0004** (milk, Main Branch) auto-marked `EXPIRED` by `refreshBatchStatuses()`; expired stock is excluded from FEFO sale allocation; write-off from the expired batch (**WOF-000002/3**) posted a balanced journal (Dr 5100 Write-offs / Cr 1100 Inventory) and reduced batch remaining 46→43. Expiry watchlist (≤ 30 days) verified with batch B0002. |
| **H** | **Customer consent** | Mother & Baby journey: enrollment only via explicit `JOURNEY` consent; baby name / EDD visible to admin but **stripped (null + hiddenFields)** for the cashier lacking `customer_sensitive_data.view`; cashier attempt to edit journey sensitive fields → `403 FORBIDDEN`/`SENSITIVE_FORBIDDEN`; audits written for `consent.changed`, `journey.updated` and `sensitive_data.accessed`; duplicate customer phone → `409`. No medical inference anywhere in the flow. |
| **I** | **Accounting integrity** | **Every** journal in the database verified balanced (query returned zero unbalanced entries); **trial balance totals 13,177,060 pesewas on both debit and credit sides** (`balanced: true`); P&L month-to-date: revenue 393,000 / expenses 110,100 / net 282,900; an intentionally unbalanced manual journal was **rejected** (`UNBALANCED`); a balanced manual journal posted and its reversal created the inverse entry with the trial balance still balanced afterwards. |
| **J** | **Cash reconciliation** | Register close math verified: expected cash = opening float + cash sales − cash refunds + pay-ins − pay-outs; the close endpoint persists `countedCash/expectedCash/variance` and raises a manager notification on variance (CRITICAL above GH₵ 50); cash refunds were observed decrementing the session cash total (24,000 → 10,500 across returns); pay-outs post an expense + journal. Card/MoMo/bank totals reconcile separately and are never counted as physical cash. |

## 3. Module-level verification coverage

Every one of the 30 modules was backend-verified (curl) and browser-smoke-tested before sign-off, including: products & categories (create/edit/variants/guards), inventory (adjust SET/DELTA, write-offs, valuation), batches (quarantine/release/expiry), stocktakes (count → variance → approve → STOCKTAKE movements), transfers (submit→approve→dispatch→receive, e.g. TRF-000004), purchases (PO lifecycle, approval separation, receiving with batch creation and 5% overage guard), suppliers (ledger, payments, duplicate guard), warehouses, wholesale (WSO-000008 lifecycle through dispatch, delivery POD-124, invoice INV-000004 at qty-break pricing 11,000/unit vs retail 12,000, FIFO payment allocation), customers/loyalty (earn/redeem/reverse/adjust with journals), promotions & bundles (margin checks), expenses (submit→approve→pay), accounting (accounts, journals, reversal, reports), reports (summaries + CSV export with proper headers), users/roles/branches, notifications, audit, settings (incl. tax categories, receipt footer), integrations (honest NOT_CONFIGURED statuses), sync conflicts (list + resolve), registers (open/close/cash movements/session details), dashboard, POS (bootstrap/checkout/park/customer search).

## 4. How to re-run manual verification

With the dev server running (`bun run dev`) and the database seeded:

```bash
# 1. Log in and keep the session cookie
curl -s -c /tmp/jar.txt -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@repententerprise.com","password":"Admin@123"}'

# 2. Exercise an endpoint and check the envelope
curl -s -b /tmp/jar.txt 'http://localhost:3000/api/inventory?pageSize=5' | head -c 400

# 3. Check accounting integrity (must be balanced: true)
curl -s -b /tmp/jar.txt 'http://localhost:3000/api/accounting/reports?type=trial_balance'

# 4. Idempotency: POST a checkout twice with the same clientRef and
#    confirm the second response contains "replayed": true
```

Repeat with each demo account (`cashier@`, `manager@`, …) to verify permission gating (expect `403 FORBIDDEN` on endpoints outside the role) and branch scoping (expect `403 BRANCH_FORBIDDEN` cross-branch as a pinned user). In the browser, walk the daily flows in [USER-GUIDE.md](USER-GUIDE.md) and watch for toasts, table refreshes and console cleanliness at desktop and 390 px widths.

## 5. Known residual risk (stated honestly)

- Manual verification — however thorough — is not a regression suite. When the platform allows test files, the curl scenarios above are the natural blueprint for automated API tests.
- Load/soak testing was not performed in the sandbox.
- The offline disconnect scenario (E) was verified at the component/API seams rather than through a prolonged real network outage.

---

*Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.*
