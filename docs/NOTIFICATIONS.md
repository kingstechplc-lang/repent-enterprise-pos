# Notifications — Delivery Methods (In-app + Email/SMTP)

Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.

## 1. What was delivered (Stage 1)

A complete notification system with **two delivery channels** and **admin control over which channel each event uses**:

| Capability | Where |
|---|---|
| In-app notifications (existing, extended) | Bell icon in the header (unread badge, 60 s poll) + Administration → Notifications module |
| Email notifications via **SMTP** | Same events, sent through your existing SMTP configuration (environment variables) |
| Per-event method control | Administration → Notifications → **Delivery Methods** card (In-app / Email toggles per event) — settings managers only |
| Email recipients | Admin-managed list (up to 20 addresses) in the same card |
| Test delivery | "Send test notification" runs a TEST event through the exact same dispatch path and reports what each method did |
| Business-event triggers | Low stock and out-of-stock alerts fire automatically after POS sales, manual stock adjustments and stock write-offs (deduplicated per product for 12 hours) |

## 2. Events

| Event | Fires when | Default methods |
|---|---|---|
| `LOW_STOCK` | A stock-tracked product's ORG-WIDE on-hand quantity falls to or below its reorder level (> 0) after a sale / adjustment / write-off | In-app on, Email off |
| `OUT_OF_STOCK` | A stock-tracked product's org-wide on-hand quantity reaches 0 (or below) | In-app on, Email off |
| `ANNOUNCEMENT` | A manager posts an announcement (New announcement dialog) | In-app on, Email off |
| `TEST` | Admin presses "Send test notification" | In-app on, Email on |
| `REVIEW_SUBMITTED` | A signed-in customer submits a product review (Stage 7) — waits for approval in Online Shop → Reviews | In-app on, Email off |
| `RETURN_REQUESTED` | A customer requests a return on a completed order (Stage 7) — waits in Online Shop → Returns | In-app on, Email off |

(The e-commerce `NEW_ORDER` / `ORDER_PAID` events are documented with their stages — see docs/ECOMMERCE-STAGE3-ORDERS.md and docs/ECOMMERCE-STAGE5-PAYMENTS.md; the Stage 7 additions follow the same registry.)

Legacy sync notices (e.g. offline oversold stock) continue to appear in-app as before.

**Deduplication:** stock alerts for the same product are suppressed for 12 hours after one fires, so a busy till cannot spam. Dedup keys are stored on the notification row (`dedupKey` = `EVENT:productId`).

## 3. Email (SMTP) configuration

Email uses the SAME environment variables the system already declares for email delivery:

```
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USER=notifications@yourdomain.com
SMTP_PASS=********
SMTP_FROM=notifications@yourdomain.com   # optional, defaults to SMTP_USER
SMTP_SECURE=false                        # optional; 'true' forces implicit TLS (port 465)
```

Set them in **Vercel → Project → Settings → Environment Variables**, redeploy, then open Administration → Notifications → Delivery Methods:

- The banner shows the honest SMTP status (`CONFIGURED` with the hostname, or `NOT_CONFIGURED` listing the exact missing variables).
- Gmail/Google Workspace: enable 2FA and create an **App Password**; use `smtp.gmail.com`, port 587.
- Zoho / other providers: use their SMTP host, port 587 (STARTTLS) or 465 (implicit TLS).

## 4. Admin method configuration

1. Open **Administration → Notifications**.
2. The **Delivery Methods** card (visible only to settings managers) lists every event with two toggles: **In-app** and **Email**.
3. Enter email recipients (comma-separated, up to 20 valid addresses).
4. Press **Save methods** — changes apply to new events immediately.
5. Press **Send test notification** — a TEST event runs through the real dispatch path. The result honestly reports:
   - In-app: created or not
   - Email: `SENT`, `FAILED` (with the SMTP error), `NOT_CONFIGURED`, or `NO_RECIPIENTS`

All method changes and email attempts are recorded in the **Audit Log** (`notification.settings.updated`, `notification.email`, `notification.test`).

## 5. Honesty guarantees (what the system never does)

- **No fake success.** Without SMTP variables, email attempts return `NOT_CONFIGURED` and nothing is sent. Notification rows record the real per-row email outcome (`emailStatus`: `SENT | FAILED | NOT_CONFIGURED | NO_RECIPIENTS`) with the SMTP error when it fails.
- **In-app off + Email off** for announcements is rejected with a clear error instead of silently vanishing.
- Email failures **never break the business flow** — a sale, adjustment or write-off completes regardless (the dispatcher catches its own errors).
- Emails carry the KINGSTECH PLC credit; the From address defaults to `SMTP_USER` unless `SMTP_FROM` is set.

## 6. Where emails come from / rate considerations

Every dispatch sends one email to the whole recipient list (max 20) via one SMTP connection with 10–15 s timeouts (safe for serverless). Alerts are deduplicated per product per 12 h, so steady-state email volume stays low even on active tills. For high-volume needs (daily summaries, digests) see Future work below.

## 7. Troubleshooting

| Symptom | Likely cause / fix |
|---|---|
| Banner says NOT_CONFIGURED | One or more `SMTP_*` variables missing/empty — the banner lists them exactly. |
| Test says `FAILED` with a 535 auth error | Wrong `SMTP_USER`/`SMTP_PASS` (Gmail: use an App Password). |
| Test says `FAILED` with timeout | Provider blocks outbound SMTP or wrong port; try 465 + `SMTP_SECURE=true`. |
| Test says `NO_RECIPIENTS` | Recipients list is empty — add addresses and save. |
| Notification says `Email: no recipients` | Same as above at dispatch time. |
| Low-stock email not arriving | Check the event's Email toggle is on, recipients saved, SMTP configured — then Audit Log → `notification.email` for the real outcome. |
| Duplicate stock alerts | Dedup window is 12 h per product/event; check `dedupKey` on the rows. |

## 8. Customer order SMS (Task 48 — delivered)

The shop texts the CUSTOMER (not staff) at every lifecycle step of their order —
PLACED / CONFIRMED / READY / COMPLETED / CANCELLED — to the phone number they
gave at checkout. **Admin-managed** in Administration → Notifications →
**Customer Order SMS**: a master switch (OFF by default), per-event toggles, and
a test-send with honest outcomes.

- **Gateway**: `SMS_API_KEY` + `SMS_SENDER_ID` (Arkesel v2 shape; an alternate
  Arkesel-shaped endpoint may be set with `SMS_API_URL`). Until both exist,
  attempts report `NOT_CONFIGURED` and NOTHING is sent — but every attempt is
  still audit-logged (`ecommerce.order.customer_sms` for lifecycle sends,
  `customer_sms.test` for tests) with its real outcome.
- **Exactly-once by construction**: each SMS fires only after the lifecycle
  transition has committed (the order state machine guarantees each step
  happens at most once per order — including the payment-driven auto-confirm
  and the reservation auto-expiry sweep).
- **Never-throw**: a gateway failure can never break checkout, a staff
  transition, or the payment webhook.
- Admin surface: GET/PATCH `/api/notifications/config` (`customerSms` section)
  and POST `/api/notifications/customer-sms/send-test` (settings managers only).

## 9. Future work (not part of Stage 1 / 48)

- WhatsApp delivery channel (adapter boundary already declared in Integrations; needs provider credentials).
- Daily sales digests, scheduled reports by email.
- Per-user (role-targeted) in-app notifications; currently in-app rows are org-wide.

---

*Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.*
