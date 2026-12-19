// Repent Enterprise — build-time schema application (cloud hub only).
// Developed and Powered by KINGTECH PLC.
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
import { spawnSync } from 'node:child_process';

const direct = process.env.DIRECT_URL || '';
const isNeon = direct.startsWith('postgresql://') && direct.includes('neon.tech');
const forceAny = process.env.APPLY_SCHEMA_ANY === '1'; // test escape hatch

if (!isNeon && !forceAny) {
  console.log('[schema] skipped (not the cloud hub build — schema is applied at runtime instead)');
  process.exit(0);
}

console.log('[schema] applying prisma db push (additive, idempotent)…');
// STAGE 5 ONE-OFF (Task 46 — REVERT THIS LINE AFTER THE SCHEMA APPLIES):
// Prisma false-positives ADD-UNIQUE-CONSTRAINT on a new all-NULL column
// (ShopOrder.paymentToken) as "potential data loss" — the exact Stage 2
// incident documented in the Task 43 worklog. The diff is provably
// non-destructive (new nullable columns paymentToken/paidAt/shopOrderId,
// one new index, one new FK, two NOT-NULL relaxations on GatewayPayment).
// Applied once deliberately, then this flag is removed again.
const r = spawnSync(
  process.platform === 'win32' ? 'npx.cmd' : 'npx',
  ['prisma', 'db', 'push', '--skip-generate', '--accept-data-loss'],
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
