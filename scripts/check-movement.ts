import { readFileSync } from 'fs';
const env = readFileSync('.env', 'utf8');
const m = env.match(/^DATABASE_URL=(.+)$/m);
if (m) process.env.DATABASE_URL = m[1].trim();
async function main() {
  const { db } = await import('../src/lib/db');
  const movements = await db.stockMovement.findMany({
    where: { type: 'SALE' },
    orderBy: { createdAt: 'desc' },
    take: 2,
    include: { location: { select: { code: true, name: true, storefrontId: true } }, product: { select: { name: true } } },
  });
  for (const mv of movements) {
    console.log(`${mv.createdAt.toISOString()} | ${mv.product.name} | qty ${mv.quantity} | location: ${mv.location.code} (${mv.location.storefrontId ? 'SHOP' : 'branch-shared'})`);
  }
  await db.$disconnect();
}
main().catch(e => { console.error(e); process.exit(1); });
