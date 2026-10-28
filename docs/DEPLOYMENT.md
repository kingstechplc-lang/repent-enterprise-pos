# Deployment

Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.

## 1. Running in this sandbox / preview environment

The build environment runs the app with **Bun**:

```bash
bun install
cp .env.example .env           # DATABASE_URL=file:/home/z/my-project/db/custom.db
bun run db:push                # sync the Prisma schema to db/custom.db
bun run db:seed                # (optional, dev) seed the demo organisation
bun run dev                    # next dev -p 3000
```

- The dev server listens on **port 3000** and logs to `dev.log`.
- This preview platform exposes **only the `/` route** to users — that is why the product is a hash-routed single-page app (`/#/pos`, `/#/dashboard`, …) with the backend on `/api/*`. Any reverse proxy in front of the app simply proxies `/` and `/api/*`.
- The platform mandates the **SQLite** Prisma client; PostgreSQL deployment (e.g. Neon) is documented in §3 and in [DATABASE.md](DATABASE.md).
- Service workers require a **secure context**: on `localhost` during development they register fine; over plain HTTP on a LAN they will not (the app still works online, minus the offline shell).

### Production build (any Node/Bun host, SQLite)

```bash
bun run build      # next build + assembles .next/standalone
bun run start      # NODE_ENV=production bun .next/standalone/server.js
```

`next.config.ts` sets `output: "standalone"`, so `.next/standalone` contains a self-contained server. For a classic retail box (single shop server, LAN tills), this plus a persistent volume for `db/custom.db` and an HTTPS reverse proxy (Caddy/Nginx) is a complete deployment:

- back up `db/custom.db` on a schedule (it is the system of record while on SQLite);
- run one instance only — SQLite does not want multiple writers.

## 2. Vercel + Neon PostgreSQL (recommended serverless target)

**Note:** this could not be executed from the build sandbox (no cloud accounts available); the steps below are the deployment handover.

1. **Create a Neon project** (PostgreSQL). Neon provides two connection strings — take both.
2. **Switch the Prisma provider** (one-time, see [DATABASE.md §7](DATABASE.md)):
   ```prisma
   datasource db {
     provider  = "postgresql"
     url       = env("DATABASE_URL")
     directUrl = env("DIRECT_URL")
   }
   ```
3. **Create the schema** from your machine or CI (the direct URL is required for migrations):
   ```bash
   DATABASE_URL="<pooled url>" DIRECT_URL="<direct url>" bunx prisma migrate deploy
   # first time: bunx prisma migrate dev --name init_postgres  (or prisma db push)
   ```
4. **Import the project into Vercel** and set the environment variables:

   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | Neon **pooled** connection string (`…-pooler…neon.tech/…?sslmode=require`) — used by the running app |
   | `DIRECT_URL` | Neon **direct** (non-pooled) connection string — used by the Prisma CLI/migrations |
   | Integration vars | optional, as per [INTEGRATIONS.md](INTEGRATIONS.md) |

5. **Deploy** (`vercel` CLI or Git integration). Next.js builds with `output: "standalone"`; Vercel handles it natively. Prisma engines are generated during `bun install`/build.
6. **Seed (first go-live only)**: run `bun prisma/seed.ts` against the Neon database, or — preferred for production — open the app and use the **first-run setup wizard** instead of the demo seed.
7. **Connection hygiene:** the app already uses a single cached `PrismaClient` per serverless instance; the pooled endpoint avoids exhausting Neon connections. Migrations must always go through `DIRECT_URL` (Neon's pooled endpoint does not support the advisory locks Prisma Migrate needs).
8. **Post-deploy checklist:** log in, change every demo password (or seed via the wizard with real credentials), set the VAT rate in Settings → Tax, configure branches/locations, then open the first register.

## 3. General Node host (VPS, Docker, retail server)

1. Provision Node 20+ (or Bun) + a PostgreSQL database (Neon, RDS, self-hosted — any).
2. Same provider switch as above; set `DATABASE_URL` (+ `DIRECT_URL` if using a pooled proxy like PgBouncer).
3. `bun install && bun run build && bun run start` (or `pm2`/`systemd` unit around `.next/standalone/server.js`).
4. Terminate TLS at your proxy; the session cookie automatically becomes `secure` in production.
5. Schedule database backups; keep the audit log and journal tables (they are the financial record).
6. If you stay on SQLite for a single-server deployment: keep exactly one app instance and back up `db/custom.db`.

## 4. Environment variables

See [`.env.example`](../.env.example) for the full annotated contract. Summary:

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | SQLite path (current) or PostgreSQL/Neon pooled URL (production) |
| `DIRECT_URL` | for Neon | Direct (non-pooled) URL used by Prisma migrations |
| `PAYMENT_GATEWAY_PROVIDER` / `_BASE_URL` / `_API_KEY` / `_API_SECRET` | no | Payment gateway (card & mobile money) |
| `SMS_API_KEY`, `SMS_SENDER_ID` | no | SMS provider |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID` | no | WhatsApp Business |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | no | Email |

Unset integration variables leave the corresponding adapter honestly `NOT_CONFIGURED` — no simulated success (see [INTEGRATIONS.md](INTEGRATIONS.md)).

---

*Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.*
