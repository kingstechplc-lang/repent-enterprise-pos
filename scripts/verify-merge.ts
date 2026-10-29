import { readFileSync } from 'fs';

// Load DATABASE_URL from .env BEFORE the Prisma client connects.
// The OS env has a stale file: URL that must be overridden.
const env = readFileSync('.env', 'utf8');
const m = env.match(/^DATABASE_URL=(.+)$/m);
if (m) process.env.DATABASE_URL = m[1].trim();

async function main() {
  const { db } = await import('../src/lib/db');

  const org = await db.organization.findFirst();
  if (!org) throw new Error('No organization found in database.');

  const a = await db.storefront.findUnique({
    where: { orgId_code: { orgId: org.id, code: 'KAS-TEST-A' } },
    include: { locations: true, registers: true },
  });
  const b = await db.storefront.findUnique({
    where: { orgId_code: { orgId: org.id, code: 'KAS-TEST-B' } },
    include: { locations: true, registers: true },
  });

  console.log('A active:', a?.isActive, '| A locations:', a?.locations.length, '| A registers:', a?.registers.length);
  console.log('B active:', b?.isActive, '| B locations:', b?.locations.map(l => l.code), '| B registers:', b?.registers.map(r => r.name));

  // Deactivate B (merge target) to clean up test residue.
  if (b?.isActive) {
    await db.storefront.update({ where: { id: b.id }, data: { isActive: false } });
    console.log('B deactivated (test cleanup).');
  }

  await db.$disconnect();
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
