// Repent Enterprise — Task 81 E2E: boot a disposable embedded PostgreSQL,
// push the Prisma schema, seed it, and keep it alive while the standalone
// production server + browser/harness checks run. Developed and Powered by
// KINGSTECH PLC.
//
//   bun scripts/e2e-comms-db.ts          # keeps running until killed
//   READY file: /tmp/comms-e2e-ready     # contains the DATABASE_URL
//   bun scripts/e2e-comms-db.ts --stop  # or: kill the process
import EmbeddedPostgres from 'embedded-postgres';
import { spawnSync } from 'child_process';
import { writeFileSync, rmSync, existsSync } from 'fs';

const DIR = '/tmp/epg-comms';
const PORT = 5433;
const URL = `postgres://repent:repent@127.0.0.1:${PORT}/repent`;
const READY = '/tmp/comms-e2e-ready';

if (process.argv.includes('--stop')) {
  try { rmSync(READY, { force: true }); } catch {}
  try { spawnSync('pkill', ['-f', 'epg-comms'], { stdio: 'ignore' }); } catch {}
  try { spawnSync('pg_ctl', ['-D', DIR, 'stop', '-m', 'immediate', '-o', `-p ${PORT}`], { stdio: 'ignore' }); } catch {}
  console.log('stop requested');
  process.exit(0);
}

if (!existsSync(DIR)) {
  const pg = new EmbeddedPostgres({ databaseDir: DIR, user: 'repent', password: 'repent', port: PORT, persistent: true, authMethod: 'md5' });
  await pg.initialise();
  await pg.start();
  await pg.createDatabase('repent');
  console.log('[e2e-db] fresh cluster up on', URL);
} else {
  const pg = new EmbeddedPostgres({ databaseDir: DIR, user: 'repent', password: 'repent', port: PORT, persistent: true, authMethod: 'md5' });
  await pg.start();
  console.log('[e2e-db] existing cluster restarted on', URL);
}

// Schema push + seed via the project's own tooling.
const env = { ...process.env, DATABASE_URL: URL, DIRECT_URL: URL };
const push = spawnSync('bunx', ['prisma', 'db', 'push', '--skip-generate', '--accept-data-loss'], { env, stdio: 'inherit' });
if (push.status !== 0) { console.error('[e2e-db] prisma db push FAILED'); process.exit(1); }

const seed = spawnSync('bun', ['prisma/seed.ts'], { env, stdio: 'inherit' });
if (seed.status !== 0) { console.error('[e2e-db] seed FAILED'); process.exit(1); }

writeFileSync(READY, URL);
console.log('[e2e-db] READY —', URL);

// Keep alive; the embedded cluster is a child process that dies with us.
setInterval(() => {}, 60_000);
process.on('SIGINT', async () => {
  try { rmSync(READY, { force: true }); } catch {}
  process.exit(0);
});
