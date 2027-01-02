# Deployment

Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.

## 1. Running in the build sandbox / preview environment

The build environment runs the app with **Bun** against the production Neon database:

```bash
bun install                      # postinstall runs `prisma generate`
cp .env.example .env             # DATABASE_URL + DIRECT_URL (Neon PostgreSQL)
bun run db:push                  # sync the Prisma schema (uses DIRECT_URL)
bun run db:seed                  # (optional) seed the demo organisation
bun run dev                      # next dev -p 3000
```

- The dev server listens on **port 3000** and logs to `dev.log`.
- This preview platform exposes **only the `/` route** to users — that is why the product is a hash-routed single-page app (`/#/pos`, `/#/dashboard`, …) with the backend on `/api/*`. Any reverse proxy in front of the app simply proxies `/` and `/api/*`.
- Service workers require a **secure context**: on `localhost` during development they register fine; over plain HTTP on a LAN they will not (the app still works online, minus the offline shell).

### Production build (any Node/Bun host)

```bash
bun run build      # next build + assembles .next/standalone
bun run start      # NODE_ENV=production bun .next/standalone/server.js
```

`next.config.ts` sets `output: "standalone"`, so `.next/standalone` contains a self-contained server. For a classic retail box (single shop server, LAN tills), this plus a PostgreSQL database and an HTTPS reverse proxy (Caddy/Nginx) is a complete deployment.

## 2. Vercel + Neon PostgreSQL — LIVE (executed 28 Oct 2026)

The system is deployed and running:

| Component | Value |
|---|---|
| Source (private) | https://github.com/kingstechplc-lang/repent-enterprise-pos |
| Production app | https://repent-enterprise-pos.vercel.app |
| Database | Neon PostgreSQL — pooled endpoint (`…-pooler…` + `pgbouncer=true`) for the runtime, direct endpoint for migrations |
| Git integration | Connected — every push to `main` on GitHub auto-deploys to production |

What was done (the recipe, for future environments):

1. **Neon project** supplies two connection strings: pooled (`-pooler` suffix, for serverless runtime) and direct (for migrations).
2. **Prisma provider** is `postgresql` with `url = env("DATABASE_URL")` + `directUrl = env("DIRECT_URL")`.
3. **Schema + seed**: `bun run db:push` (direct URL) then `bun run db:seed` — creates the 66-table schema and the demo organisation.
4. **Vercel project** `repent-enterprise-pos` (Next.js framework detected) with env vars:

   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | Neon **pooled** connection string (`…-pooler…neon.tech/…?sslmode=require&pgbouncer=true`) — used by the running app |
   | `DIRECT_URL` | Neon **direct** (non-pooled) connection string — used by the Prisma CLI/migrations |
   | Integration vars | optional, as per [INTEGRATIONS.md](INTEGRATIONS.md) |

5. **Deploy** — `vercel deploy --prod` (or Git integration). `postinstall: prisma generate` guarantees the client is generated during the Vercel build.
6. **Connection hygiene:** the app already uses a single cached `PrismaClient` per serverless instance; the pooled endpoint avoids exhausting Neon connections. Migrations must always go through `DIRECT_URL` (Neon's pooled endpoint does not support the advisory locks Prisma Migrate needs).
7. **Post-deploy checklist:** log in, change every demo password (or re-seed via the wizard with real credentials), set the VAT rate in Settings → Tax, configure branches/locations, then open the first register.

Verified after deployment: `GET /` 200, login API against production, dashboard with live Neon data, POS bootstrap, and a production sale (`RCP-000004`, MOMO) completing the full write path (serverless → pooled Neon → transaction → journal → FEFO stock ledger).

## 3. General Node host (VPS, Docker, retail server)

1. Provision Node 20+ (or Bun) + a PostgreSQL database (Neon, RDS, self-hosted — any).
2. Same provider switch as above; set `DATABASE_URL` (+ `DIRECT_URL` if using a pooled proxy like PgBouncer).
3. `bun install && bun run build && bun run start` (or `pm2`/`systemd` unit around `.next/standalone/server.js`).
4. Terminate TLS at your proxy; the session cookie automatically becomes `secure` in production.
5. Schedule database backups; keep the audit log and journal tables (they are the financial record).

## 4. Environment variables

See [`.env.example`](../.env.example) for the full annotated contract. Summary:

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | PostgreSQL/Neon pooled URL (`pgbouncer=true` for serverless) |
| `DIRECT_URL` | yes | Direct (non-pooled) URL used by Prisma migrations |
| `PAYSTACK_SECRET_KEY` + `NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY` | no | Paystack card & mobile money (`PAYSTACK_WEBHOOK_SECRET` optional). Test keys start `sk_test_`, live keys `sk_live_` |
| `SMS_API_KEY`, `SMS_SENDER_ID` | no | SMS provider (`SMS_API_URL` optional custom endpoint) |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID` | no | WhatsApp Business |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | no | Email (`SMTP_FROM`, `SMTP_SECURE` optional) |
| `SITE_HOST` | recommended | The secured marketing-website domain, bare host (e.g. `repententerprise.com`) — serves the website at that host with clean URLs + SEO/sitemap; www variants are tolerated automatically; accepts a comma-separated list (first entry = canonical) |
| `SHOP_HOST` | recommended | The storefront's own domain, bare host (e.g. `shop.repententerprise.com`) — arms clean URLs + SEO/sitemap |
| `POS_HOST` | no | Optional memorable staff/admin entrance (e.g. `pos.repententerprise.com`); unset → the website's Staff sign-in points at the deployment's vercel.app production URL automatically |
| `COMMS_PUBLIC_URL` | no | Explicit override for links in outbound messages (unsubscribe, SMS callbacks). Default resolution: `COMMS_PUBLIC_URL` → `SITE_HOST` → `VERCEL_URL` |
| `CRON_SECRET` | no | Authenticates the 23:58 UTC `/api/cron/digests` daily-digest sweep |

Unset integration variables leave the corresponding adapter honestly `NOT_CONFIGURED` — no simulated success (see [INTEGRATIONS.md](INTEGRATIONS.md)). The **Go-Live Readiness** module (Administration in the app) shows the live status of every one of these against the running deployment, and [OWNER-HANDBOOK.md](OWNER-HANDBOOK.md) documents the full go-live runbook (keys, domain, support lines, routines).

---

*Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.*
