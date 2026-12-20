# Local Branch Deployment (Docker or Native)

Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.

This guide explains how to run the complete system **on a laptop inside a
branch shop** — the same application as head office uses, but against a
database that lives on the laptop, continuously replicated with the cloud hub
(https://repent-enterprise-pos.vercel.app). It is written for shop staff and
IT support, not for software engineers: every step is a numbered instruction
with the exact command to type.

For the replication design and its guarantees (what replicates, conflict
handling, security), see [SYNC_ARCHITECTURE.md](SYNC_ARCHITECTURE.md). For the
separate browser-level offline sales queue, see
[OFFLINE-SYNC.md](OFFLINE-SYNC.md).

## 1. What you get

- **The till works with NO internet.** The laptop holds a full copy of the
  business database — users, products, prices, stock, customers, accounts — so
  selling, receiving stock, returns and reports all keep working during an
  outage. Nothing is lost: every change is recorded locally first.
- **Everything syncs automatically when online.** A sync process inside the
  application pushes local changes to head office and pulls everyone else's
  changes every 20 seconds while the internet is up. No buttons to press.
- **Same logins as head office.** Staff use their usual email and password;
  permissions and branch scoping arrive with the data.
- **Receipts are namespaced per branch.** A branch with code tag `TEMA` mints
  receipts like `RCP-TEMA-000123` — unique by design, so two branches never
  produce the same number even while both are offline.

## 2. Before you start (one-time, on the cloud hub)

Ask an administrator to do this once, from any browser, on the cloud hub
(https://repent-enterprise-pos.vercel.app):

1. Log in as an administrator and open **Administration → Offline & Sync →
   Server sync**.
2. Click **Initialize / repair sync infrastructure**. Run it once after this
   release is deployed (it is safe to re-run — it repairs and never destroys).
3. Click **Add device** to register the branch laptop:
   - give it a clear name (e.g. "Tema Shop — Till Laptop"),
   - choose the branch it belongs to,
   - pick a **unique code tag** of 2–6 letters/digits, ideally the town short
     code (e.g. `TEMA` for Tema, `KAS` for Kasoa) — it appears on every
     receipt the branch prints.
4. Copy **both** things the dialog shows:
   - the **device key** (a long code, shown only ONCE — if it is lost, the
     device must be revoked and re-registered), and
   - the generated **.env snippet** (it already contains the device id, the
     code tag and the other settings).

Keep these private: the device key is what authenticates this laptop to head
office.

## 3. Option A — Docker (recommended)

Docker bundles the application and its PostgreSQL database into two
containers that start together and survive reboots. This is the simplest and
most reliable path for a shop laptop.

**Prerequisites**

- Docker Desktop (Windows 10/11 with the WSL 2 backend, or macOS) — from
  https://www.docker.com/products/docker-desktop/. During installation accept
  the WSL 2 prompt; after installation make sure it shows "Engine running".
- At least 4 GB RAM for Docker.
- The project source: `git clone
  https://github.com/kingstechplc-lang/repent-enterprise-pos` (or download and
  extract the ZIP), e.g. into `C:\repent-pos` (Windows) or `~/repent-pos`
  (macOS/Linux).

**Installation steps**

1. Open a terminal in the project folder (Windows: Docker Desktop must be
   running).
2. Create the environment file from the template:
   ```bash
   cp deploy/.env.example .env
   ```
   (Windows PowerShell: `Copy-Item deploy\.env.example .env`)
3. Open `.env` in any text editor and fill in the three values from section 2:
   `SYNC_DEVICE_ID`, `SYNC_DEVICE_KEY` and `SYNC_CODE_TAG`. Leave everything
   else as it is — the database URLs are handled automatically.
4. Build and start:
   ```bash
   docker compose up -d --build
   ```
   The first build takes several minutes (it installs everything). Wait for
   it to return to the prompt.
5. Watch the first boot (recommended):
   ```bash
   docker compose logs -f app
   ```
   You will see "Waiting for database...", then the schema being created,
   then the server starting and the sync daemon bootstrapping — downloading
   the entire dataset from head office. This takes minutes, not hours.
6. Open **http://localhost:3000**. While bootstrap is still running the
   login page shows an amber banner — "This till is downloading the latest
   data from headquarters…" — wait for it to disappear.
7. Log in with the **usual staff accounts** (the same email and password as
   at head office). You are running the branch till.

**Everyday Docker commands**

| Action | Command |
|---|---|
| Watch the application logs | `docker compose logs -f app` |
| Check both containers are running | `docker compose ps` |
| Restart after a laptop reboot | `docker compose up -d` (or just reboot — Docker Desktop autostarts it) |
| Refresh the database image | `docker compose pull db && docker compose up -d` |
| Stop everything | `docker compose stop` |
| Update to a new release | `git pull && docker compose up -d --build` |

Updates are safe: the branch's data lives in the `repent-db` volume, which
rebuilds never touch, and the container applies any new tables/columns to the
existing database automatically on start.

**Backup (do this weekly, or daily for a busy shop)**

```bash
docker compose exec db pg_dump -U repent repent > backup-20260131.sql
```

Use today's date in the filename and copy the file to a USB stick or cloud
drive. Windows tip: run this from Command Prompt (cmd), not PowerShell —
PowerShell's `>` redirect can re-encode the file. Alternative that avoids the
issue entirely:

```bash
docker compose exec db pg_dump -U repent repent -f /tmp/backup.sql
docker compose cp db:/tmp/backup.sql backup-20260131.sql
```

**Restore (after laptop replacement or disk failure)**

1. Put the backup file next to `docker-compose.yml`, then:
   ```bash
   docker compose stop app
   docker compose exec db psql -U repent -d postgres -c "DROP DATABASE repent;" -c "CREATE DATABASE repent OWNER repent;"
   cat backup-20260131.sql | docker compose exec -T db psql -U repent -d repent
   docker compose start app
   ```
   (Windows Command Prompt: replace `cat` with `type`.)
2. The app restarts and continues syncing from where the backup stood; the
   hub re-delivers anything that changed since.

## 4. Option B — Native (no Docker)

For shops that cannot run Docker Desktop. You install PostgreSQL and run the
application directly.

**Prerequisites**

- **Node.js 20+ or Bun 1.x** (https://nodejs.org or https://bun.sh — either
  works; commands below use `bun`, replace with `npm run`/`npx` if you chose
  Node).
- **PostgreSQL 16** installed as a service
  (https://www.postgresql.org/download/). On Windows, accept the default
  options and remember the `postgres` superuser password you type during
  installation.

**Create the database (once)**

Open a SQL shell as the PostgreSQL administrator — on Windows: Start Menu →
"SQL Shell (psql)", press Enter for every prompt except the password; on
macOS/Linux: `psql -U postgres` — then run:

```sql
CREATE USER repent WITH PASSWORD 'repent';
CREATE DATABASE repent OWNER repent;
```

(Type `\q` to leave the shell.)

**Install and run**

From the project folder:

1. Install dependencies (this also generates the database client — takes a
   few minutes):
   ```bash
   bun install
   ```
2. Create the environment file:
   ```bash
   cp deploy/.env.example .env
   ```
3. Edit `.env`:
   - set both `DATABASE_URL` and `DIRECT_URL` to
     `postgresql://repent:repent@localhost:5432/repent` (Docker used `db`
     as the host; native installs use `localhost`),
   - fill in `SYNC_DEVICE_ID`, `SYNC_DEVICE_KEY` and `SYNC_CODE_TAG` from
     section 2.
4. Create the database schema:
   ```bash
   bunx prisma db push
   ```
   **Do NOT run `bun run db:seed`** — a branch never seeds demo data; the
   shop's real data arrives from head office via bootstrap.
5. Build the application (a few minutes):
   ```bash
   bun run build
   ```
6. Start it:
   ```bash
   bun run start
   ```
   The standalone production server listens on **port 3000** by default
   (`PORT=4000 bun run start` changes it). Open http://localhost:3000, wait
   for the amber "downloading the latest data from headquarters" banner to
   disappear, then log in with the usual staff accounts.

Windows note: if the server exits immediately with an address error
(`EADDRNOTAVAIL`), Windows is exporting the PC name as `HOSTNAME`, which the
server tries to bind to. Run `set HOSTNAME=0.0.0.0` (Command Prompt) before
`bun run start`.

**Start automatically with the laptop**

- Windows: open Task Scheduler → Create Task. General: "Run whether user is
  logged on or not". Trigger: "At startup". Action: start program `cmd` with
  arguments `/c "cd /d C:\repent-pos && bun run start"`. The till then comes
  up by itself after every reboot.
- macOS: create `~/Library/LaunchAgents/com.kingstech.repent-pos.plist` with
  `RunAtLoad=true` and a `WorkingDirectory` of the project folder running the
  start command, then `launchctl load
  ~/Library/LaunchAgents/com.kingstech.repent-pos.plist`.

**Native backup**

```bash
pg_dump -U repent repent > backup-20260131.sql
```

Restore with `psql -U repent -d repent < backup-20260131.sql` (stop the
application first; consider dropping and recreating the database as in
section 3 so the restore starts clean).

## 5. Daily operation

- **The "Local · TAG" badge** in the application header tells you this
  browser session is served by the branch's own replica, and shows the
  branch code tag (e.g. "Local · TEMA"). No badge = you are on the cloud hub.
- **Sync panel:** Administration → Offline & Sync → Server sync shows the
  replication state — status (idle / syncing / offline / error), rows waiting
  to upload, the last successful sync, dead-lettered rows and a **Sync now**
  button. Checking it once a day is enough; it is also the first place
  support will ask about.
- **During an internet outage: do nothing. Keep selling.** Sales are written
  to the local database and stamped with the branch tag; they upload
  automatically when the link returns. Card/mobile-money payments record as
  usual because the local server is what authorises them.
- **Receipts show the branch tag** (`RCP-TEMA-000123`) by design — that is
  how the system guarantees unique numbers across all branches, online or
  offline.
- **Other tills in the shop** (a second cashier PC, a tablet) can open
  `http://<laptop-ip>:3000` on the shop network and use the same application
  against the same local server.

## 6. Troubleshooting

| Symptom | What it means / what to do |
|---|---|
| Sync status shows **OFFLINE** | The internet or the hub is unreachable. Nothing is broken — keep working; changes queue in the local database and upload automatically. Check the router/modem if it lasts. |
| Sync status shows **ERROR** with a message | Call the administrator. Most common cause: this device was revoked on the hub — the administrator re-registers it (Add device) and you update `SYNC_DEVICE_ID`/`SYNC_DEVICE_KEY` in `.env`, then `docker compose up -d` (or restart the app). |
| "Invalid credentials" right after install | Bootstrap is still running — the staff accounts have not arrived yet. Wait for the amber banner on the login page ("This till is downloading the latest data from headquarters…") to disappear (minutes), then log in normally. |
| Dead-lettered rows in the Server sync panel | A few changes could not be applied after many retries. Open Administration → Offline & Sync → Server sync → **Retry dead-lettered**; if they refuse to clear, note the message and call the administrator. |
| Laptop replaced or re-imaged | Install fresh (section 3 or 4) with the same `.env` if you have it (same device identity), or ask the administrator to register a new device — with a **new unique code tag** — and revoke the old one. The full dataset re-downloads automatically. |
| Receipt codes look like `RCP-TEMA-000123` | By design — every branch mints its own collision-free number series. |
| Time is wrong on the laptop | Fix it and keep automatic time sync (NTP) ON. Timestamps decide which edit wins when the same row is changed in two places; a wrong clock can make branch edits lose to older head-office edits. |
| Branch was offline for a very long time (90+ days) | The hub keeps about 90 days of changes for pickup. After that, the safe path is a fresh bootstrap: `docker compose down -v`, then `docker compose up -d --build` (this wipes the LOCAL copy only — all business data still lives on the hub — and re-downloads everything). |
| Nothing loads on http://localhost:3000 | `docker compose ps` — both `db` and `app` should be "running/healthy". Then `docker compose logs -f app` and read the last lines; "Waiting for database..." for more than two minutes means the `db` container failed — restart it with `docker compose restart db`. |

## 7. Data & backups

- The laptop holds a **full replica** of the business database — products,
  stock, sales history, customers, the accounting ledgers. A `pg_dump` backup
  (section 3) is therefore a complete disaster-recovery copy of the branch's
  world, including its own sales and the replicated data.
- Back up at least weekly (daily for a busy shop) and keep at least two
  copies (laptop + USB stick or cloud drive).
- **Nothing extra is needed on the hub** — it already receives every branch
  change as it syncs; its own backups are the head-office responsibility.

## 8. Environment variable reference

All values live in `.env` (copied from `deploy/.env.example`). Only the
device values need filling in — the rest ship with working defaults.

| Variable | Required | Meaning | Default |
|---|---|---|---|
| `APP_MODE` | yes (branch) | `local` = branch replica mode: local database, sync triggers + daemon start at boot. Unset on the cloud hub. | unset |
| `DATABASE_URL` | yes | Runtime connection to the local PostgreSQL (`db` host with Docker, `localhost` native). | — |
| `DIRECT_URL` | yes | Non-pooled connection used by `prisma db push` (entrypoint step 2 / manual runs). Same database as `DATABASE_URL` on a branch. | — |
| `CLOUD_SYNC_URL` | for replication | Base URL of the cloud hub this branch replicates with. | — |
| `SYNC_DEVICE_ID` | for replication | Device id from the hub's Add device dialog. | — |
| `SYNC_DEVICE_KEY` | for replication | Device key from the same dialog — shown ONCE; revocable on the hub. | — |
| `SYNC_CODE_TAG` | recommended | Unique 2–6 char branch tag (A–Z, 0–9) namespacing every document number, e.g. `RCP-TEMA-000123`. | — |
| `SYNC_INTERVAL_MS` | no | Sync cycle interval in milliseconds. | `20000` (minimum `5000`) |
| `BRANCH_ID` | no | Branch id (cuid) to pin the UI to this branch — display only. | unset |
| `PORT` | no | HTTP port of the standalone server. Docker maps host 3000 → container 3000. | `3000` |
| `HOSTNAME` | no | Bind address for the standalone server. The Docker image pins `0.0.0.0`; native Windows users may need to set it (see section 4). | `0.0.0.0` |

If `CLOUD_SYNC_URL`, `SYNC_DEVICE_ID` and `SYNC_DEVICE_KEY` are not all set,
the installation runs as a **standalone local** copy (no replication) — useful
for demos, not for a real branch.

---

*Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.*
