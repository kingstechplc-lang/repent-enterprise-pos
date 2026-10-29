import { readFileSync } from 'fs';
// The sandbox OS env carries a stale DATABASE_URL (file:…); force-load the project .env value.
const env = readFileSync('.env', 'utf8');
const m = env.match(/^DATABASE_URL=(.+)$/m);
if (m) process.env.DATABASE_URL = m[1].trim();

async function main() {
  const { db } = await import('../src/lib/db');
  const branches = await db.branch.findMany({ select: { id: true, code: true, name: true, isActive: true } });
  const cats = await db.category.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, _count: { select: { products: true } } } });
  const locs = await db.stockLocation.findMany({ select: { id: true, code: true, name: true, type: true, branchId: true, isActive: true } });
  const regs = await db.register.findMany({ select: { id: true, name: true, branchId: true, isActive: true } });
  const users = await db.user.findMany({ select: { id: true, name: true, email: true, isSuperAdmin: true, isActive: true, branchId: true }, orderBy: { name: 'asc' } });
  console.log('BRANCHES:', JSON.stringify(branches));
  console.log('CATEGORIES:', JSON.stringify(cats.map(c => ({ n: c.name, p: c._count.products }))));
  console.log('LOCATIONS:', JSON.stringify(locs));
  console.log('REGISTERS:', JSON.stringify(regs));
  console.log('USERS:', JSON.stringify(users.map(u => ({ n: u.name, e: u.email, sa: u.isSuperAdmin, act: u.isActive, b: u.branchId }))));
  await db.$disconnect();
}
main().catch(e => { console.error(e); process.exit(1); });
