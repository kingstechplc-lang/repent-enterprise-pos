# Security

Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.

This document describes the security model as implemented in the code: authentication, authorisation, tenant/branch isolation, audit trail, privacy of maternal data, and account hygiene.

## 1. Authentication (`src/lib/auth.ts`)

| Aspect | Implementation |
|---|---|
| Password hashing | **scrypt** (Node `crypto`): random 16-byte hex salt, 64-byte derived key, stored as `scrypt$salt$hash`. Verification uses `crypto.timingSafeEqual` — no string comparison of hashes. |
| Password policy | Minimum 8 characters (enforced by zod at user creation and in the setup wizard), maximum 128. No composition rules are forced — organisations should choose strong passphrases. Password hashes are never returned by any API (`passwordHash` is excluded from every user query). |
| Sessions | **DB-backed opaque tokens**: 32 random bytes (hex) issued at login; only the **SHA-256 hash** of the token is stored in the `Session` table. A database leak does not expose usable session tokens. |
| Session cookie | `re_session`, `httpOnly` (no JS access), `sameSite=lax`, `path=/`, `secure` in production (`NODE_ENV`), 12-hour expiry. |
| Session invalidation | Logout sets `revokedAt` on the session row (server-side revoke, not just cookie deletion). Sessions also fail closed when expired, revoked, or when the user has been deactivated. |
| Login rate limiting | `LoginAttempt` table records every attempt (email, ip, success). **5 failed attempts for an email (per IP) within 15 minutes locks further attempts** until the window passes. |
| Setup lockout | The first-run wizard (`/api/setup/wizard`) only functions while **zero users exist**; afterwards it returns `403 SETUP_LOCKED`. |

There is no signing secret (no `AUTH_SECRET`): sessions are random opaque tokens validated against the database, so no JWT key management is required in the current implementation.

## 2. Authorisation — RBAC (`src/lib/permissions.ts`, `src/lib/api.ts`)

- **Default deny.** Every API route declares the permission it requires when wrapped by `route({ permission: '…' })`. No permission declared-then-matched ⇒ `403 FORBIDDEN`. There are no "open" business endpoints; only `auth/login`, `setup/status` and `setup/wizard` are public.
- **Catalog of 75 fine-grained permissions** (view/create/update/approve splits per domain — e.g. `sales.refund` vs `sales.refund.approve`, `inventory.transfer.create` vs `…approve/dispatch/receive`). Roles are rows (`Role` + `RolePermission`), editable at runtime by role managers.
- **Super admin bypass:** `User.isSuperAdmin` short-circuits permission checks (used for break-glass operations such as approving one's own PO).
- **Enforcement is server-side.** The sidebar/button gating in the UI (`nav.ts`, module components) is cosmetic convenience; the `route()` wrapper re-checks every request, so direct API calls cannot bypass the UI.
- **7 default role templates** seeded: `SUPER_ADMIN`, `BRANCH_MANAGER`, `CASHIER`, `INVENTORY_OFFICER`, `WAREHOUSE_MANAGER`, `WHOLESALE_REP`, `ACCOUNTANT` (full matrix in [USER-GUIDE.md](USER-GUIDE.md)).
- **Approval separation** is part of authorisation: a PO creator cannot approve their own PO (unless super admin); refunds over GH₵ 200 require `sales.refund.approve`; discounts, stocktake variances, transfers and wholesale orders each have separate approval permissions.

## 3. Branch isolation (multi-tenant within the org)

Users are pinned to a branch (`User.branchId`) or org-wide (`null`). `resolveBranchScope()` in `api.ts` is applied by every branch-sensitive endpoint:

- a pinned user requesting another branch's data gets **403 `BRANCH_FORBIDDEN`**;
- list endpoints silently filter to the pinned user's branch;
- cross-branch writes (adjustments, returns, receiving) validate the entity's branch before touching it.

Verified in practice: a Main-branch manager sees only Main inventory/sales/returns, and cross-branch reads return `BRANCH_FORBIDDEN` (see [TESTING.md](TESTING.md), scenario D).

## 4. Audit trail (`AuditLog`, `audit()` in `api.ts`)

Auditing is built into the API layer — mutations call `audit()` with actor, org/branch, action, entity type/id, outcome and JSON `meta`. Recorded events include:

- authentication: login (success/failure), logout, `setup.completed`;
- sales: `sale.completed` (with code/total/payments), `sale.returned` (refund total, sale code), register `register.opened`/`register.closed` (expected vs counted cash, variance), cash movements, payouts;
- inventory: `inventory.adjusted` (before/after, mode), `inventory.write_off`, `inventory.batch_status` (from→to), stocktake lifecycle, transfer lifecycle;
- purchasing/wholesale: PO submit/approve/reject/cancel (with reasons), goods receipts, supplier payments, order/invoice/payment lifecycle events;
- administration: user/role/branch changes (with changed fields), settings changes;
- **privacy events**: `consent.changed`, `journey.updated`, and `sensitive_data.accessed` (see §5);
- sync: `sync.conflict_resolved` (with the resolution note).

The Audit Logs module (`audit.view` permission) exposes the register with filters; audit writes are best-effort and never break the business transaction.

## 5. Maternal-data privacy (Mother & Baby journey)

The Mother & Baby journey stores potentially sensitive maternal data. The model is **consent-based with field-level access control**:

- **Consent first.** A customer is enrolled in the journey only through an explicit **`JOURNEY` consent** record (`CustomerConsent`; types `JOURNEY`, `MARKETING`, `REMINDERS`). Opting out revokes the consent and archives the journey — the API returns `optedOut: true` rather than deleting history.
- **Sensitive fields are stripped, not just hidden.** `expectedDeliveryDate`, `babyName`, `babyDob`, `babyGender` are only serialised for users holding `customer_sensitive_data.view`. Users without it receive those fields as `null` plus an explicit `hiddenFields` list — the data never leaves the server for them. (By default only Super Admin and Branch Manager hold this permission.)
- **Write protection.** PATCHing any sensitive field without the permission returns **403 `SENSITIVE_FORBIDDEN`**.
- **Read surveillance.** Every exercise of sensitive-data visibility writes a `sensitive_data.accessed` audit entry — who looked, at which customer, when.
- **No medical inference.** The system records only what staff enter (stage `ANTENATAL → POSTNATAL → INFANT_CARE → TODDLER_FAMILY → COMPLETED` and the fields above). It performs **no medical analysis, prediction or advice** — journey stages exist to group products and reminders, not to diagnose.

## 6. Other protections

- **Safe errors:** unexpected exceptions are logged server-side and returned as generic 500s; validation errors return field-level details but never stack traces.
- **Idempotent money endpoints:** POS checkout deduplicates on `clientRef` (replayed sales return the original); supplier payments have a duplicate guard (409 `DUPLICATE` within 60 s).
- **Input validation:** all bodies pass through zod schemas (`validate()`) with typed 400s; unknown/oversized values are rejected before business logic runs.
- **Money integrity:** integer minor units end-to-end and balanced-journal enforcement make financial tampering through normal flows detectable (trial balance must always balance).
- **PWA cache policy:** the service worker never caches `/api/*` (see [OFFLINE-SYNC.md](OFFLINE-SYNC.md)), so business data is always fetched live and never served stale from the proxy cache.

## 7. Recommendations for production hardening

Implemented as honest gaps rather than pretend features: (1) serve exclusively over HTTPS (cookie `secure` flag is already production-gated); (2) put the app behind a rate-limiting proxy for brute-force defence in depth; (3) change all seeded demo passwords immediately; (4) schedule routine `Session` cleanup for expired/revoked rows; (5) back up `db/custom.db` (or the Neon database) on a fixed schedule — the audit and ledger tables are the system of record.

---

*Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.*
