# Integrations

Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.

## 1. Design: adapter boundary, honestly reported

External integrations (payment gateway, SMS, WhatsApp, email) follow a single pattern:

- The system knows **where a provider would plug in** (the adapter boundary — status endpoint, settings, and the flows that would call the provider),
- the **required credentials are declared explicitly** as environment variables, and
- until every required variable is present, the integration reports **`NOT_CONFIGURED`** with a list of the missing variables.

There is **no simulated success anywhere**: unconfigured payment providers do not fake approvals, unconfigured SMS/WhatsApp/email do not pretend to send. Users see the truth. The only always-available integration is **CSV export** (Reports & Analytics), which needs no credentials.

## 2. Current status: NOT CONFIGURED

No provider credentials exist in this deployment environment. The Integrations module (Administration → Integrations, permission `integrations.manage`) therefore reports every credential-based provider as **NOT_CONFIGURED** today, listing exactly which variables are missing.

## 3. Environment variable contract

These are the **exact** variables checked by the integrations status endpoint (`src/app/api/integrations/route.ts`). A provider flips to `CONFIGURED` only when **all** of its variables are set to non-empty values.

| Provider | Required env vars | Purpose |
|---|---|---|
| **Paystack (Card & Mobile Money)** | `PAYSTACK_SECRET_KEY` · `NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY` (webhook signature: `PAYSTACK_WEBHOOK_SECRET`, optional) | Server-verified online card and MoMo payment collection at the POS — see [PAYSTACK_INTEGRATION.md](PAYSTACK_INTEGRATION.md) |
| **SMS Notifications** | `SMS_API_KEY` · `SMS_SENDER_ID` (`SMS_API_URL` optional) | Customer order lifecycle updates (Task 48) + transaction alerts |
| **WhatsApp Business** | `WHATSAPP_TOKEN` · `WHATSAPP_PHONE_ID` | Digital receipts and customer engagement over WhatsApp |
| **Email (SMTP)** | `SMTP_HOST` · `SMTP_PORT` · `SMTP_USER` · `SMTP_PASS` | Email delivery for notifications (In-app/Email delivery-methods system), reports and digital receipts — see [NOTIFICATIONS.md](NOTIFICATIONS.md) |
| **Accounting Data Export (CSV)** | — (none) | Export sales, inventory and financial data for your accountant — available now from Reports & Analytics |

A commented template for all of these ships in [`.env.example`](../.env.example).

## 4. How to configure each provider

**Paystack (card & mobile money).** The payment gateway is implemented against Paystack (Task 40): set `PAYSTACK_SECRET_KEY` and `NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY` (from your Paystack dashboard — test keys first), optionally `PAYSTACK_WEBHOOK_SECRET`. Until they are set, the POS honestly reports Paystack as `NOT_CONFIGURED` and no online payment tiles appear. Full onboarding, webhook registration and the 17-case sandbox test matrix: [PAYSTACK_INTEGRATION.md](PAYSTACK_INTEGRATION.md). The POS payment methods (Card, Mobile Money) are already modelled against clearing accounts (1030 / 1020) with mandatory transaction references and *pending verification* status; once the gateway is live, verification moves from statement reconciliation to gateway confirmation.

**SMS.** Set `SMS_API_KEY` (provider API key) and `SMS_SENDER_ID` (registered sender name, max 11 characters for most Ghanaian providers). Default adapter is the Arkesel v2 API (POST `{sender, message, recipients}` with an `api-key` header); any Arkesel-shaped gateway can be pointed at via `SMS_API_URL`. Live use today: **customer order lifecycle SMS** (placed/confirmed/ready/completed/cancelled — admin-managed in Administration → Notifications → Customer Order SMS). Future: transaction alerts and customer messaging (receipts-by-SMS, journey reminders once consents allow).

**WhatsApp Business.** Set `WHATSAPP_TOKEN` (permanent access token from the Meta Business portfolio) and `WHATSAPP_PHONE_ID` (the WhatsApp Business phone number id). Used for digital receipts and customer engagement.

**Email (SMTP).** Set `SMTP_HOST` and `SMTP_PORT` (e.g. 587), plus the mailbox `SMTP_USER` / `SMTP_PASS`. Used for report delivery and digital receipts.

After setting variables, restart the app and open **Administration → Integrations**: the provider should report `CONFIGURED` with an empty missing-variables list. The module also shows the notification **channels** configured in org settings (SMS/WhatsApp/email provider selections and the digital-receipts toggle from Settings).

## 5. Image storage (separate provider contract)

Product images use their own pluggable provider architecture (Settings → Image Storage): **Database** (built-in, zero setup), **Vercel Blob** (`BLOB_READ_WRITE_TOKEN`) and **Cloudinary** (`CLOUDINARY_*`). Costs, switching and architecture: [IMAGE-STORAGE.md](IMAGE-STORAGE.md).

## 6. Behaviour when unconfigured (what users see today)

| Area | Behaviour while NOT_CONFIGURED |
|---|---|
| POS payments | Cash works fully. Card / Mobile Money / Bank transfer are still selectable and are **recorded against their clearing accounts with a mandatory reference and *pending verification* status** — they reconcile when the bank/gateway statement arrives. Nothing is auto-approved. |
| Offline | Only cash sales may be queued offline (non-cash needs online verification). |
| Digital receipts | Receipts print locally (browser print). SMS/WhatsApp/email delivery simply does not run — no "message sent" claims. Email NOTIFICATIONS honestly report NOT_CONFIGURED until SMTP is set (Administration → Notifications → Delivery Methods). |
| Integrations module | Each provider shows status, purpose and the exact missing variables; the page states plainly that the adapter boundary is implemented but no live calls are made until credentials are verified. |
| Accounting export | Fully available (CSV from Reports & Analytics) — no credentials required. |

This honesty-first design means the books only ever contain events that actually happened — a core requirement for a retail system of record.

---

*Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.*
