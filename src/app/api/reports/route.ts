// Repent Enterprise — reports engine: sales, inventory, stock-ageing and customer
// analytics, all computed from live ledger data (Sale/SaleLine/SalePayment/
// SaleReturn/InventoryBalance/StockBatch/Customer). Branch scoping is enforced
// server-side; branch-restricted users only ever see their own branch.
// Day grouping uses UTC dates — the org timezone (Africa/Accra) is UTC+0.
// Developed and Powered by KINGSTECH PLC.
import { Prisma } from '@prisma/client';
import { route, resolveBranchScope, ApiError, pagination } from '@/lib/api';
import { db } from '@/lib/db';

export type ColumnKind = 'text' | 'money' | 'qty' | 'int' | 'pct' | 'date' | 'datetime';
export type ReportColumn = { key: string; label: string; kind: ColumnKind; summarize?: boolean };

export type ReportResult = {
  type: string;
  title: string;
  columns: ReportColumn[];
  rows: Record<string, string | number | null>[];
  totals: Record<string, number | null> | null;
  meta: Record<string, unknown>;
};

const REPORT_TYPES = [
  'sales_summary', 'sales_by_product', 'sales_by_category', 'sales_by_cashier', 'sales_by_payment',
  'inventory_valuation', 'expiring', 'slow_moving', 'customer_analytics',
] as const;

function parseDate(v: string | null, endOfDay = false): Date | undefined {
  if (!v) return undefined;
  const iso = v.length === 10 ? `${v}T${endOfDay ? '23:59:59.999' : '00:00:00'}` : v;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? undefined : d;
}

function num(v: unknown): number {
  return Number(v ?? 0);
}

/** Sums numeric columns (unless summarize === false) across rows. */
function computeTotals(columns: ReportColumn[], rows: Record<string, any>[]): Record<string, number | null> | null {
  const summable = columns.filter((c) => c.summarize !== false && (c.kind === 'money' || c.kind === 'qty' || c.kind === 'int'));
  if (summable.length === 0 || rows.length === 0) return null;
  const totals: Record<string, number | null> = {};
  for (const c of summable) totals[c.key] = rows.reduce((sum, r) => sum + num(r[c.key]), 0);
  return totals;
}

export const GET = route({ permission: 'reports.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const sp = ctx.searchParams;
  const type = sp.get('type') ?? 'sales_summary';
  if (!REPORT_TYPES.includes(type as any)) {
    throw new ApiError(400, 'VALIDATION_ERROR', `Unknown report type "${type}". Available: ${REPORT_TYPES.join(', ')}.`);
  }

  const from = parseDate(sp.get('from'));
  const to = parseDate(sp.get('to'), true);
  const branchId = resolveBranchScope(ctx.user, sp.get('branchId')?.trim() || null);
  const days = Math.min(365, Math.max(1, parseInt(sp.get('days') || '30', 10) || 30));
  const { take, skip, page, pageSize } = pagination(sp, 50);
  const org = await db.organization.findUnique({ where: { id: orgId }, select: { timezone: true, currency: true } });

  const meta: Record<string, unknown> = {
    type, from: from?.toISOString() ?? null, to: to?.toISOString() ?? null,
    branchId, days, timezone: org?.timezone ?? 'Africa/Accra',
  };

  // ---------------------------------------------------------------------------------
  if (type === 'sales_summary') {
    const saleStatus = ['COMPLETED', 'PARTIALLY_RETURNED', 'RETURNED'];
    const [salesRows, returnRows] = await Promise.all([
      db.$queryRaw`
        SELECT to_char(s."createdAt", 'YYYY-MM-DD') AS day, COUNT(*) AS transactions,
               COALESCE(SUM(s."subtotal"), 0) AS gross,
               COALESCE(SUM(s."discountTotal"), 0) AS discounts,
               COALESCE(SUM(s."taxTotal"), 0) AS tax
        FROM "Sale" s
        WHERE s."orgId" = ${orgId} AND s."status" IN (${saleStatus[0]}, ${saleStatus[1]}, ${saleStatus[2]})
          AND s."createdAt" >= ${from ?? new Date(0)} AND s."createdAt" <= ${to ?? new Date('2999-01-01')}
          ${branchId ? Prisma.sql`AND s."branchId" = ${branchId}` : Prisma.empty}
        GROUP BY 1 ORDER BY 1 ASC`,
      db.$queryRaw`
        SELECT to_char(r."createdAt", 'YYYY-MM-DD') AS day, COUNT(*) AS returnsCount, COALESCE(SUM(r."refundTotal"), 0) AS returns
        FROM "SaleReturn" r
        WHERE r."orgId" = ${orgId}
          AND r."createdAt" >= ${from ?? new Date(0)} AND r."createdAt" <= ${to ?? new Date('2999-01-01')}
          ${branchId ? Prisma.sql`AND r."branchId" = ${branchId}` : Prisma.empty}
        GROUP BY 1 ORDER BY 1 ASC`,
    ]);

    const byDay = new Map<string, any>();
    for (const r of salesRows as any[]) {
      byDay.set(r.day, {
        date: r.day, transactions: num(r.transactions), gross: num(r.gross),
        discounts: num(r.discounts), returnsCount: 0, returns: 0, tax: num(r.tax),
      });
    }
    for (const r of returnRows as any[]) {
      const row = byDay.get(r.day) ?? { date: r.day, transactions: 0, gross: 0, discounts: 0, returnsCount: 0, returns: 0, tax: 0 };
      row.returnsCount = num(r.returnsCount);
      row.returns = num(r.returns);
      byDay.set(r.day, row);
    }
    const rows = [...byDay.values()].map((r) => ({ ...r, net: r.gross - r.returns }));

    const columns: ReportColumn[] = [
      { key: 'date', label: 'Date', kind: 'date', summarize: false },
      { key: 'transactions', label: 'Transactions', kind: 'qty' },
      { key: 'gross', label: 'Gross Sales', kind: 'money' },
      { key: 'discounts', label: 'Discounts', kind: 'money' },
      { key: 'returnsCount', label: 'Refunds', kind: 'qty' },
      { key: 'returns', label: 'Returns', kind: 'money' },
      { key: 'net', label: 'Net Sales', kind: 'money' },
      { key: 'tax', label: 'Tax', kind: 'money' },
    ];
    return { type, title: 'Sales Summary', columns, rows, totals: computeTotals(columns, rows), meta };
  }

  // ---------------------------------------------------------------------------------
  if (type === 'sales_by_product') {
    const [rowsRaw, countRows] = await Promise.all([
      db.$queryRaw`
        SELECT l."productId" AS id, l."productName" AS name, l.sku AS sku,
               COALESCE(SUM(l.qty), 0) AS qtySold,
               COALESCE(SUM(l."lineTotal"), 0) AS revenue,
               COALESCE(SUM(l."qtyReturned"), 0) AS returnsQty
        FROM "SaleLine" l
        JOIN "Sale" s ON s.id = l."saleId"
        WHERE s."orgId" = ${orgId} AND s."status" != 'VOID'
          AND s."createdAt" >= ${from ?? new Date(0)} AND s."createdAt" <= ${to ?? new Date('2999-01-01')}
          ${branchId ? Prisma.sql`AND s."branchId" = ${branchId}` : Prisma.empty}
        GROUP BY l."productId", l."productName", l.sku
        ORDER BY revenue DESC
        LIMIT ${take} OFFSET ${skip}`,
      db.$queryRaw`
        SELECT COUNT(*) AS n FROM (
          SELECT l."productId"
          FROM "SaleLine" l
          JOIN "Sale" s ON s.id = l."saleId"
          WHERE s."orgId" = ${orgId} AND s."status" != 'VOID'
            AND s."createdAt" >= ${from ?? new Date(0)} AND s."createdAt" <= ${to ?? new Date('2999-01-01')}
            ${branchId ? Prisma.sql`AND s."branchId" = ${branchId}` : Prisma.empty}
          GROUP BY l."productId", l."productName", l.sku
        )`,
    ]);
    const rows = (rowsRaw as any[]).map((r) => ({
      id: r.id, name: r.name, sku: r.sku, qtySold: num(r.qtySold), revenue: num(r.revenue), returnsQty: num(r.returnsQty),
    }));
    const columns: ReportColumn[] = [
      { key: 'name', label: 'Product', kind: 'text', summarize: false },
      { key: 'sku', label: 'SKU', kind: 'text', summarize: false },
      { key: 'qtySold', label: 'Qty Sold', kind: 'qty' },
      { key: 'revenue', label: 'Revenue', kind: 'money' },
      { key: 'returnsQty', label: 'Returned', kind: 'qty' },
    ];
    return {
      type, title: 'Sales by Product', columns, rows, totals: computeTotals(columns, rows),
      meta: { ...meta, total: num((countRows as any[])[0]?.n), page, pageSize },
    };
  }

  // ---------------------------------------------------------------------------------
  if (type === 'sales_by_category') {
    const rowsRaw = await db.$queryRaw`
      SELECT COALESCE(parent.name || ' › ' || c.name, c.name, 'Uncategorised') AS category,
             COALESCE(SUM(l.qty), 0) AS qty,
             COALESCE(SUM(l."lineTotal"), 0) AS revenue
      FROM "SaleLine" l
      JOIN "Sale" s ON s.id = l."saleId"
      LEFT JOIN "Product" p ON p.id = l."productId"
      LEFT JOIN "Category" c ON c.id = p."categoryId"
      LEFT JOIN "Category" parent ON parent.id = c."parentId"
      WHERE s."orgId" = ${orgId} AND s."status" != 'VOID'
        AND s."createdAt" >= ${from ?? new Date(0)} AND s."createdAt" <= ${to ?? new Date('2999-01-01')}
        ${branchId ? Prisma.sql`AND s."branchId" = ${branchId}` : Prisma.empty}
      GROUP BY 1
      ORDER BY revenue DESC`;
    const rows = (rowsRaw as any[]).map((r) => ({ category: r.category ?? 'Uncategorised', qty: num(r.qty), revenue: num(r.revenue) }));
    const columns: ReportColumn[] = [
      { key: 'category', label: 'Category', kind: 'text', summarize: false },
      { key: 'qty', label: 'Units Sold', kind: 'qty' },
      { key: 'revenue', label: 'Revenue', kind: 'money' },
    ];
    return { type, title: 'Sales by Category', columns, rows, totals: computeTotals(columns, rows), meta };
  }

  // ---------------------------------------------------------------------------------
  if (type === 'sales_by_cashier') {
    const rowsRaw = await db.$queryRaw`
      SELECT u.id, u.name AS cashier,
             COUNT(*) AS transactions,
             COALESCE(SUM(s.total), 0) AS revenue
      FROM "Sale" s
      JOIN "User" u ON u.id = s."userId"
      WHERE s."orgId" = ${orgId} AND s."status" != 'VOID'
        AND s."createdAt" >= ${from ?? new Date(0)} AND s."createdAt" <= ${to ?? new Date('2999-01-01')}
        ${branchId ? Prisma.sql`AND s."branchId" = ${branchId}` : Prisma.empty}
      GROUP BY u.id, u.name
      ORDER BY revenue DESC`;
    const rows = (rowsRaw as any[]).map((r) => {
      const tx = num(r.transactions);
      const revenue = num(r.revenue);
      return { id: r.id, cashier: r.cashier, transactions: tx, revenue, avgBasket: tx > 0 ? Math.round(revenue / tx) : 0 };
    });
    const columns: ReportColumn[] = [
      { key: 'cashier', label: 'Cashier', kind: 'text', summarize: false },
      { key: 'transactions', label: 'Transactions', kind: 'qty' },
      { key: 'revenue', label: 'Revenue', kind: 'money' },
      { key: 'avgBasket', label: 'Avg Basket', kind: 'money', summarize: false },
    ];
    return { type, title: 'Sales by Cashier', columns, rows, totals: computeTotals(columns, rows), meta };
  }

  // ---------------------------------------------------------------------------------
  if (type === 'sales_by_payment') {
    const rowsRaw = await db.$queryRaw`
      SELECT sp.method,
             COUNT(*) AS transactions,
             COALESCE(SUM(sp.amount), 0) AS amount,
             COALESCE(SUM(CASE WHEN sp.status = 'PENDING_VERIFICATION' THEN 1 ELSE 0 END), 0) AS pendingVerification
      FROM "SalePayment" sp
      JOIN "Sale" s ON s.id = sp."saleId"
      WHERE s."orgId" = ${orgId} AND s."status" != 'VOID'
        AND s."createdAt" >= ${from ?? new Date(0)} AND s."createdAt" <= ${to ?? new Date('2999-01-01')}
        ${branchId ? Prisma.sql`AND s."branchId" = ${branchId}` : Prisma.empty}
      GROUP BY sp.method
      ORDER BY amount DESC`;
    const rows = (rowsRaw as any[]).map((r) => ({
      method: String(r.method), transactions: num(r.transactions), amount: num(r.amount), pendingVerification: num(r.pendingVerification),
    }));
    const columns: ReportColumn[] = [
      { key: 'method', label: 'Method', kind: 'text', summarize: false },
      { key: 'transactions', label: 'Payments', kind: 'qty' },
      { key: 'amount', label: 'Amount', kind: 'money' },
      { key: 'pendingVerification', label: 'Pending Verification', kind: 'qty' },
    ];
    return { type, title: 'Payments Mix', columns, rows, totals: computeTotals(columns, rows), meta };
  }

  // ---------------------------------------------------------------------------------
  if (type === 'inventory_valuation') {
    // Branch scope maps to a set of stock locations (branch-restricted users see
    // only their branch's locations; org-wide users see everything).
    let locationIds: string[] | null = null;
    if (branchId) {
      const locs = await db.stockLocation.findMany({ where: { branchId }, select: { id: true } });
      locationIds = locs.map((l) => l.id);
      if (locationIds.length === 0) {
        const cols: ReportColumn[] = [
          { key: 'name', label: 'Product', kind: 'text', summarize: false },
          { key: 'sku', label: 'SKU', kind: 'text', summarize: false },
          { key: 'onHand', label: 'On Hand', kind: 'qty' },
          { key: 'costPrice', label: 'Unit Cost', kind: 'money', summarize: false },
          { key: 'value', label: 'Stock Value', kind: 'money' },
        ];
        return { type, title: 'Inventory Valuation', columns: cols, rows: [], totals: { onHand: 0, value: 0 }, meta };
      }
    }
    const locFilter = locationIds ? Prisma.sql`AND b."locationId" IN (${Prisma.join(locationIds)})` : Prisma.empty;
    const [rowsRaw, totalRaw] = await Promise.all([
      db.$queryRaw`
        SELECT p.id, p.name, p.sku, p."costPrice", COALESCE(SUM(b.quantity), 0) AS onHand,
               COALESCE(SUM(b.quantity), 0) * p."costPrice" AS value
        FROM "Product" p
        LEFT JOIN "InventoryBalance" b ON b."productId" = p.id ${locFilter}
        WHERE p."orgId" = ${orgId} AND p."isActive" = TRUE AND p."trackStock" = TRUE
        GROUP BY p.id, p.name, p.sku, p."costPrice"
        ORDER BY value DESC, p.name ASC
        LIMIT 100`,
      db.$queryRaw`
        SELECT COALESCE(SUM(b.quantity * p."costPrice"), 0) AS totalValue,
               COALESCE(SUM(b.quantity), 0) AS totalUnits
        FROM "InventoryBalance" b
        JOIN "Product" p ON p.id = b."productId"
        WHERE p."orgId" = ${orgId} AND p."isActive" = TRUE AND p."trackStock" = TRUE ${locFilter}`,
    ]);
    const rows = (rowsRaw as any[]).map((r) => ({
      id: r.id, name: r.name, sku: r.sku, onHand: num(r.onHand), costPrice: num(r.costPrice), value: num(r.value),
    }));
    const columns: ReportColumn[] = [
      { key: 'name', label: 'Product', kind: 'text', summarize: false },
      { key: 'sku', label: 'SKU', kind: 'text', summarize: false },
      { key: 'onHand', label: 'On Hand', kind: 'qty' },
      { key: 'costPrice', label: 'Unit Cost', kind: 'money', summarize: false },
      { key: 'value', label: 'Stock Value', kind: 'money' },
    ];
    return {
      type, title: 'Inventory Valuation', columns, rows, totals: computeTotals(columns, rows),
      meta: {
        ...meta,
        top: 100,
        grandTotalValue: num((totalRaw as any[])[0]?.totalValue),
        grandTotalUnits: num((totalRaw as any[])[0]?.totalUnits),
        grandTotalCoversAllRows: true,
      },
    };
  }

  // ---------------------------------------------------------------------------------
  if (type === 'expiring') {
    const now = new Date();
    const cutoff = new Date(now.getTime() + days * 86400000);
    const rowsRaw = await db.$queryRaw`
      SELECT sb.id, p.name AS product, p.sku, sb."batchNumber", sb."expiryDate", sb."qtyRemaining",
             COALESCE(sb."costPrice", p."costPrice") AS unitCost, sl.name AS location
      FROM "StockBatch" sb
      JOIN "Product" p ON p.id = sb."productId"
      JOIN "StockLocation" sl ON sl.id = sb."locationId"
      WHERE p."orgId" = ${orgId} AND sb."status" = 'ACTIVE' AND sb."qtyRemaining" > 0
        AND sb."expiryDate" IS NOT NULL AND sb."expiryDate" <= ${cutoff}
        ${branchId ? Prisma.sql`AND sl."branchId" = ${branchId}` : Prisma.empty}
      ORDER BY sb."expiryDate" ASC
      LIMIT 500`;
    const rows = (rowsRaw as any[]).map((r) => {
      const expiry = r.expiryDate instanceof Date ? r.expiryDate : new Date(r.expiryDate);
      return {
        id: r.id, product: r.product, sku: r.sku, batchNumber: r.batchNumber, location: r.location,
        expiryDate: expiry.toISOString(), daysLeft: Math.ceil((expiry.getTime() - now.getTime()) / 86400000),
        qtyRemaining: num(r.qtyRemaining), unitCost: num(r.unitCost), value: num(r.qtyRemaining) * num(r.unitCost),
      };
    });
    const columns: ReportColumn[] = [
      { key: 'product', label: 'Product', kind: 'text', summarize: false },
      { key: 'sku', label: 'SKU', kind: 'text', summarize: false },
      { key: 'batchNumber', label: 'Batch', kind: 'text', summarize: false },
      { key: 'location', label: 'Location', kind: 'text', summarize: false },
      { key: 'expiryDate', label: 'Expiry', kind: 'date', summarize: false },
      { key: 'daysLeft', label: 'Days Left', kind: 'int', summarize: false },
      { key: 'qtyRemaining', label: 'Qty Remaining', kind: 'qty' },
      { key: 'unitCost', label: 'Unit Cost', kind: 'money', summarize: false },
      { key: 'value', label: 'Value at Cost', kind: 'money' },
    ];
    return { type, title: `Expiring Stock (≤ ${days} days)`, columns, rows, totals: computeTotals(columns, rows), meta };
  }

  // ---------------------------------------------------------------------------------
  if (type === 'slow_moving') {
    const since = new Date(Date.now() - days * 86400000);
    let locationIds: string[] | null = null;
    if (branchId) {
      const locs = await db.stockLocation.findMany({ where: { branchId }, select: { id: true } });
      locationIds = locs.map((l) => l.id);
      if (locationIds.length === 0) {
        const cols: ReportColumn[] = [
          { key: 'name', label: 'Product', kind: 'text', summarize: false },
          { key: 'sku', label: 'SKU', kind: 'text', summarize: false },
          { key: 'onHand', label: 'On Hand', kind: 'qty' },
          { key: 'lastSaleAt', label: 'Last Sale', kind: 'datetime', summarize: false },
        ];
        return { type, title: `Slow Moving (no sales in ${days} days)`, columns: cols, rows: [], totals: { onHand: 0 }, meta };
      }
    }
    const locFilter = locationIds ? Prisma.sql`AND b."locationId" IN (${Prisma.join(locationIds)})` : Prisma.empty;
    const rowsRaw = await db.$queryRaw`
      SELECT p.id, p.name, p.sku, COALESCE(stock.onHand, 0) AS onHand, last.lastSaleAt
      FROM "Product" p
      LEFT JOIN (SELECT b."productId", SUM(b.quantity) AS onHand FROM "InventoryBalance" b GROUP BY b."productId") stock
        ON stock."productId" = p.id
      LEFT JOIN (
        SELECT l."productId", MAX(s."createdAt") AS lastSaleAt
        FROM "SaleLine" l JOIN "Sale" s ON s.id = l."saleId"
        WHERE s."orgId" = ${orgId} AND s."status" != 'VOID'
        GROUP BY l."productId"
      ) last ON last."productId" = p.id
      WHERE p."orgId" = ${orgId} AND p."isActive" = TRUE AND p."trackStock" = TRUE
        AND COALESCE(stock.onHand, 0) > 0
        AND p.id NOT IN (
          SELECT l."productId" FROM "SaleLine" l
          JOIN "Sale" s ON s.id = l."saleId"
          WHERE s."orgId" = ${orgId} AND s."status" != 'VOID' AND s."createdAt" >= ${since}
        )
      ORDER BY onHand DESC
      LIMIT 500`;
    const rows = (rowsRaw as any[]).map((r) => ({
      id: r.id, name: r.name, sku: r.sku, onHand: num(r.onHand),
      lastSaleAt: r.lastSaleAt ? new Date(r.lastSaleAt).toISOString() : null,
    }));
    const columns: ReportColumn[] = [
      { key: 'name', label: 'Product', kind: 'text', summarize: false },
      { key: 'sku', label: 'SKU', kind: 'text', summarize: false },
      { key: 'onHand', label: 'On Hand', kind: 'qty' },
      { key: 'lastSaleAt', label: 'Last Sale', kind: 'datetime', summarize: false },
    ];
    return { type, title: `Slow Moving (no sales in ${days} days)`, columns, rows, totals: computeTotals(columns, rows), meta };
  }

  // ---------------------------------------------------------------------------------
  // customer_analytics
  const [spendRowsRaw, newCount, totalCount] = await Promise.all([
    db.$queryRaw`
      SELECT c.id, c.name, c.code, COUNT(s.id) AS sales, COALESCE(SUM(s.total), 0) AS spend
      FROM "Sale" s
      JOIN "Customer" c ON c.id = s."customerId"
      WHERE s."orgId" = ${orgId} AND s."status" != 'VOID' AND s."customerId" IS NOT NULL
        AND s."createdAt" >= ${from ?? new Date(0)} AND s."createdAt" <= ${to ?? new Date('2999-01-01')}
        ${branchId ? Prisma.sql`AND s."branchId" = ${branchId}` : Prisma.empty}
      GROUP BY c.id, c.name, c.code
      ORDER BY spend DESC`,
    db.customer.count({
      where: {
        orgId,
        createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) },
      },
    }),
    db.customer.count({ where: { orgId } }),
  ]);

  const spend = (spendRowsRaw as any[]).map((r) => ({ id: r.id, name: r.name, code: r.code, sales: num(r.sales), spend: num(r.spend) }));
  const buyers = spend.length;
  const repeatCustomers = spend.filter((c) => c.sales >= 2).length;
  const totalSpend = spend.reduce((sum, c) => sum + c.spend, 0);
  const avgSpendPerCustomer = buyers > 0 ? Math.round(totalSpend / buyers) : 0;
  const top10 = spend.slice(0, 10);

  const columns: ReportColumn[] = [
    { key: 'name', label: 'Customer', kind: 'text', summarize: false },
    { key: 'code', label: 'Code', kind: 'text', summarize: false },
    { key: 'sales', label: 'Purchases', kind: 'qty' },
    { key: 'spend', label: 'Total Spend', kind: 'money' },
  ];
  return {
    type, title: 'Customer Analytics',
    columns, rows: top10, totals: computeTotals(columns, top10),
    meta: {
      ...meta,
      summary: {
        customersWithPurchases: buyers,
        repeatCustomers,
        newCustomers: newCount,
        totalCustomers: totalCount,
        avgSpendPerCustomer,
        totalSpend,
      },
    },
  };
});
