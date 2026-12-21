// Repent Enterprise — build-time schema application (cloud hub only).
// Developed and Powered by KINGSTECH PLC.
//
// Why: the cloud hub's database (Neon) must gain new tables/columns BEFORE the
// new code starts serving requests, otherwise every Prisma query that selects
// a newly-added column fails (P2022) — including login. Running `prisma db
// push` during the Vercel build applies additive schema changes atomically
// ahead of the deployment going live, with no credentials in the repo.
//
// Guard: it only runs when DIRECT_URL points at Neon (this project's hub).
// Sandbox dev (dummy file: URL), local branch builds and Docker builds all
// skip it — those apply their schema at boot instead (docker/entrypoint.sh or
// manual `bunx prisma db push`), because their database is not reachable while
// the image is being built.
//
// Task 56 — PRE-APPLY STEP (why it exists, caught live in the build gate):
// `prisma db push` classifies ADDING a unique index to an EXISTING table as
// "possible data loss" ("if there are existing duplicate values, this will
// fail") and refuses without --accept-data-loss — even when, as here, the
// indexed columns are all-NULL in existing rows so no row can possibly
// violate the new index. Rather than weakening the gate for every future
// change, the transition's two new uniques are created here FIRST with
// idempotent IF NOT EXISTS statements; `db push` then finds them already in
// place, applies the rest of the diff strictly (it still refuses anything
// genuinely destructive), and the statements stay as harmless no-ops on
// every later build. Verified end-to-end against a disposable embedded
// Postgres (scripts/repro-dbpush.mjs run harness, throwaway).
import { spawnSync } from 'node:child_process';

const direct = process.env.DIRECT_URL || '';
const isNeon = direct.startsWith('postgresql://') && direct.includes('neon.tech');
const forceAny = process.env.APPLY_SCHEMA_ANY === '1'; // test escape hatch

if (!isNeon && !forceAny) {
  console.log('[schema] skipped (not the cloud hub build — schema is applied at runtime instead)');
  process.exit(0);
}

const PRE_SQL = `
-- Task 56 transition (idempotent; all-NULL columns today, so no existing row
-- can violate the new uniques — the guard's own wording is why they refused):
ALTER TABLE "Bundle" ADD COLUMN IF NOT EXISTS "slug" TEXT;
ALTER TABLE "ShopCartItem" ADD COLUMN IF NOT EXISTS "bundleId" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "Bundle_slug_key" ON "Bundle"("slug");
CREATE UNIQUE INDEX IF NOT EXISTS "ShopCartItem_cartId_bundleId_key" ON "ShopCartItem"("cartId", "bundleId");

-- Task 65 transition (same class: a NEW unique index on the existing User
-- table refuses under the data-loss guard even though the column is all-NULL;
-- created here idempotently first so db push sees it already in place):
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "username" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS "User_username_key" ON "User"("username");
`;

console.log('[schema] pre-apply: creating transition unique indexes if missing…');
const pre = spawnSync(
  process.platform === 'win32' ? 'npx.cmd' : 'npx',
  ['prisma', 'db', 'execute', '--stdin', '--url', direct || process.env.DATABASE_URL],
  {
    stdio: ['pipe', 'inherit', 'inherit'],
    input: PRE_SQL,
    env: process.env,
  }
);
if (pre.status !== 0) {
  console.error('[schema] pre-apply FAILED — aborting build');
  process.exit(pre.status ?? 1);
}

console.log('[schema] applying prisma db push (additive, idempotent)…');
const r = spawnSync(
  process.platform === 'win32' ? 'npx.cmd' : 'npx',
  ['prisma', 'db', 'push', '--skip-generate'],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      // push through the direct (non-pooled) endpoint, like migrations
      DATABASE_URL: direct || process.env.DATABASE_URL,
    },
  }
);
if (r.status !== 0) {
  // Fail the build loudly: shipping code whose schema was not applied is
  // exactly the outage this script exists to prevent.
  console.error('[schema] prisma db push FAILED — aborting build');
  process.exit(r.status ?? 1);
}
console.log('[schema] database is in sync with prisma/schema.prisma');
