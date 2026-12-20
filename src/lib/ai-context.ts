// Repent Enterprise — AI grounding context: builds a compact, live snapshot of
// the business (sales, inventory, customers, payments) from the database so the
// AI assistant answers with REAL figures instead of guessing. Branch-restricted
// users get a snapshot scoped to their own branch.
// All money is converted from minor units (pesewas) to major units (GHS) here
// so the model never has to do (or mis-do) the conversion.
// Developed and Powered by KINGSTECH PLC.
import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';

const n = (v: unknown) => Number(v ?? 0);
const ghs = (minor: number) => (minor / 100).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const daysAgo = (d: number) => new Date(Date.now() - d * 86400000);
const qty = (v: number) => v.toLocaleString('en-GH');

export async function buildBusinessContext(orgId: string, branchId: string | null): Promise<string> {
  const now = new Date();
  const startOfToday = new Date(now); startOfToday.setUTCHours(0, 0, 0, 0); // org timezone Africa/Accra = UTC
  const branchFilter = branchId ? Prisma.sql`AND s."branchId" = ${branchId}` : Prisma.empty;
  const returnBranchFilter = branchId ? Prisma.sql`AND r."branchId" = ${branchId}` : Prisma.empty;

  // Branch-scoped inventory needs the branch's stock locations.
  let locationIds: string[] | null = null;
  if (branchId) {
    const locs = await db.stockLocation.findMany({ where: { branchId }, select: { id: true } });
    locationIds = locs.map((l) => l.id);
  }
  const locFilter = locationIds ? Prisma.sql`AND b."locationId" IN (${Prisma.join(locationIds)})` : Prisma.empty;

  const [org, branchNames, salesToday, sales7, sales30, salesPrior30, returns7, topProducts, payMix, lowStock, expiring, stockValue, customerTotal, customersNew, topCustomers] = await Promise.all([
    db.organization.findUnique({ where: { id: orgId }, select: { name: true, currencySymbol: true } }),
    db.branch.findMany({ where: { orgId }, select: { name: true }, orderBy: { name: 'asc' } }),
    db.$queryRaw`SELECT COUNT(*) AS tx, COALESCE(SUM(s."total"),0) AS gross FROM "Sale" s
      WHERE s."orgId" = ${orgId} AND s."status" IN ('COMPLETED','PARTIALLY_RETURNED','RETURNED') AND s."createdAt" >= ${startOfToday} ${branchFilter}`,
    db.$queryRaw`SELECT COUNT(*) AS tx, COALESCE(SUM(s."total"),0) AS gross FROM "Sale" s
      WHERE s."orgId" = ${orgId} AND s."status" IN ('COMPLETED','PARTIALLY_RETURNED','RETURNED') AND s."createdAt" >= ${daysAgo(7)} ${branchFilter}`,
    db.$queryRaw`SELECT COUNT(*) AS tx, COALESCE(SUM(s."total"),0) AS gross FROM "Sale" s
      WHERE s."orgId" = ${orgId} AND s."status" IN ('COMPLETED','PARTIALLY_RETURNED','RETURNED') AND s."createdAt" >= ${daysAgo(30)} ${branchFilter}`,
    db.$queryRaw`SELECT COALESCE(SUM(s."total"),0) AS gross FROM "Sale" s
      WHERE s."orgId" = ${orgId} AND s."status" IN ('COMPLETED','PARTIALLY_RETURNED','RETURNED') AND s."createdAt" >= ${daysAgo(60)} AND s."createdAt" < ${daysAgo(30)} ${branchFilter}`,
    db.$queryRaw`SELECT COUNT(*) AS cnt, COALESCE(SUM(r."refundTotal"),0) AS amt FROM "SaleReturn" r
      WHERE r."orgId" = ${orgId} AND r."createdAt" >= ${daysAgo(7)} ${returnBranchFilter}`,
    db.$queryRaw`SELECT l."productName" AS name, COALESCE(SUM(l.qty),0) AS units, COALESCE(SUM(l."lineTotal"),0) AS revenue
      FROM "SaleLine" l JOIN "Sale" s ON s.id = l."saleId"
      WHERE s."orgId" = ${orgId} AND s."status" != 'VOID' AND s."createdAt" >= ${daysAgo(30)} ${branchFilter}
      GROUP BY 1 ORDER BY revenue DESC LIMIT 5`,
    db.$queryRaw`SELECT sp.method, COALESCE(SUM(sp.amount),0) AS amount, COUNT(*) AS cnt
      FROM "SalePayment" sp JOIN "Sale" s ON s.id = sp."saleId"
      WHERE s."orgId" = ${orgId} AND s."status" != 'VOID' AND s."createdAt" >= ${daysAgo(30)} ${branchFilter}
      GROUP BY sp.method ORDER BY amount DESC`,
    db.$queryRaw`SELECT p.name, p.sku, COALESCE(SUM(b.quantity),0) AS "onHand", p."reorderLevel" AS reorder
      FROM "Product" p LEFT JOIN "InventoryBalance" b ON b."productId" = p.id ${locFilter}
      WHERE p."orgId" = ${orgId} AND p."isActive" = TRUE AND p."trackStock" = TRUE AND p."reorderLevel" IS NOT NULL AND p."reorderLevel" > 0
      GROUP BY p.id, p.name, p.sku, p."reorderLevel"
      HAVING COALESCE(SUM(b.quantity),0) <= p."reorderLevel"
      ORDER BY (p."reorderLevel" - COALESCE(SUM(b.quantity),0)) DESC LIMIT 8`,
    db.$queryRaw`SELECT p.name AS product, sb."batchNumber" AS batch, sb."expiryDate" AS expiry, sb."qtyRemaining" AS units, COALESCE(sb."costPrice", p."costPrice") AS "unitCost"
      FROM "StockBatch" sb JOIN "Product" p ON p.id = sb."productId"
      WHERE p."orgId" = ${orgId} AND sb."status" = 'ACTIVE' AND sb."qtyRemaining" > 0
        AND sb."expiryDate" IS NOT NULL AND sb."expiryDate" <= ${new Date(now.getTime() + 30 * 86400000)}
      ORDER BY sb."expiryDate" ASC LIMIT 5`,
    db.$queryRaw`SELECT COALESCE(SUM(b.quantity * p."costPrice"),0) AS value FROM "InventoryBalance" b
      JOIN "Product" p ON p.id = b."productId"
      WHERE p."orgId" = ${orgId} AND p."isActive" = TRUE AND p."trackStock" = TRUE ${locFilter}`,
    db.customer.count({ where: { orgId } }),
    db.customer.count({ where: { orgId, createdAt: { gte: daysAgo(30) } } }),
    db.$queryRaw`SELECT c.name, COALESCE(SUM(s."total"),0) AS spend, COUNT(*) AS visits
      FROM "Sale" s JOIN "Customer" c ON c.id = s."customerId"
      WHERE s."orgId" = ${orgId} AND s."status" != 'VOID' AND s."customerId" IS NOT NULL AND s."createdAt" >= ${daysAgo(30)} ${branchFilter}
      GROUP BY c.id, c.name ORDER BY spend DESC LIMIT 3`,
  ]);

  const ccy = org?.currencySymbol ?? 'GHS';
  const t = (r: unknown): any => (r as any[])[0] ?? {};
  const today = t(salesToday), w = t(sales7), m = t(sales30), prior = t(salesPrior30), ret = t(returns7);
  const monthGross = n(m.gross), priorGross = n(prior.gross);
  const trend = priorGross > 0 ? (((monthGross - priorGross) / priorGross) * 100).toFixed(1) : null;

  const lines: string[] = [];
  lines.push(`BUSINESS: ${org?.name ?? 'Repent Enterprise'} — retail (POS) in Ghana. Currency: ${ccy} (Ghana Cedi). Branches: ${branchNames.map((b) => b.name).join(', ') || '—'}${branchId ? `. Snapshot scope: ONE branch only (the asking user's branch).` : ' (snapshot covers ALL branches)'}`);
  lines.push(`AS OF: ${now.toISOString().slice(0, 16).replace('T', ' ')} UTC (= Ghana time, Africa/Accra)`);

  lines.push(`SALES (gross takings, before refunds):`);
  lines.push(`- Today: ${ccy} ${ghs(n(today.gross))} from ${qty(n(today.tx))} transactions`);
  lines.push(`- Last 7 days: ${ccy} ${ghs(n(w.gross))} from ${qty(n(w.tx))} transactions`);
  lines.push(`- Last 30 days: ${ccy} ${ghs(monthGross)} from ${qty(n(m.tx))} transactions${trend !== null ? ` (${Number(trend) >= 0 ? '+' : ''}${trend}% vs the previous 30 days)` : ''}`);
  lines.push(`- Refunds last 7 days: ${qty(n(ret.cnt))} returns totalling ${ccy} ${ghs(n(ret.amt))}`);

  if ((topProducts as any[]).length) {
    lines.push(`TOP PRODUCTS (last 30 days):`);
    for (const p of topProducts as any[]) {
      lines.push(`- ${p.name}: ${qty(n(p.units))} units, ${ccy} ${ghs(n(p.revenue))} revenue`);
    }
  } else {
    lines.push(`TOP PRODUCTS (last 30 days): no sales recorded in the period.`);
  }

  if ((payMix as any[]).length) {
    lines.push(`PAYMENT MIX (last 30 days): ${(payMix as any[]).map((p) => `${p.method} ${ccy} ${ghs(n(p.amount))} (${qty(n(p.cnt))} payments)`).join(' · ')}`);
  }

  lines.push(`INVENTORY:`);
  lines.push(`- Total stock value at cost: ${ccy} ${ghs(n((stockValue as any[])[0]?.value))}`);
  if ((lowStock as any[]).length) {
    lines.push(`- LOW / OUT OF STOCK (at or below reorder level): ${(lowStock as any[]).map((p) => `${p.name} (${p.sku}): ${qty(n(p.onHand))} on hand vs reorder level ${qty(n(p.reorder))}`).join(' · ')}`);
  } else {
    lines.push(`- LOW STOCK: nothing at or below its reorder level.`);
  }
  if ((expiring as any[]).length) {
    lines.push(`- EXPIRING BATCHES (within 30 days): ${(expiring as any[]).map((e) => `${e.product} batch ${e.batch ?? '—'} expires ${e.expiry instanceof Date ? e.expiry.toISOString().slice(0, 10) : String(e.expiry).slice(0, 10)} (${qty(n(e.units))} units)`).join(' · ')}`);
  } else {
    lines.push(`- EXPIRING BATCHES: none within 30 days.`);
  }

  lines.push(`CUSTOMERS:`);
  lines.push(`- Registered customers: ${qty(customerTotal)} (${qty(customersNew)} joined in the last 30 days)`);
  if ((topCustomers as any[]).length) {
    lines.push(`- Top spenders (last 30 days): ${(topCustomers as any[]).map((c) => `${c.name} — ${ccy} ${ghs(n(c.spend))} over ${qty(n(c.visits))} visits`).join(' · ')}`);
  }

  return lines.join('\n');
}

/** Keeps ONLY the roles the SDK understands: user + assistant (system prompt is
 *  passed with the 'assistant' role per z-ai SDK convention). */
export function toSdkMessages(systemPrompt: string, history: { role: string; content: string }[]): { role: 'user' | 'assistant'; content: string }[] {
  return [
    { role: 'assistant', content: systemPrompt },
    ...history
      .filter((h) => h.role === 'user' || h.role === 'assistant')
      .slice(-20)
      .map((h) => ({ role: h.role as 'user' | 'assistant', content: h.content })),
  ];
}

export const AI_SYSTEM_PROMPT_INTRO = (orgName: string, ccy: string) =>
  `You are the Repent Enterprise AI Assistant — an intelligent business copilot embedded in the POS & Retail Management System of ${orgName}, a retail business in Ghana (mother & baby products and general merchandise).
You help the owner, managers and staff with: sales analysis, inventory and reorder decisions, expiry management, customer & loyalty insights, pricing and promotion ideas, cash management, and general retail best practice for the Ghanaian market.

GROUNDING — the following is a LIVE SNAPSHOT of the business database. Money is in ${ccy} (Ghana Cedi), already converted from pesewas. Use these REAL figures whenever the question touches them:`;
