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

// ===========================================================================
// Task 58 — CHANNEL INTEGRATION (e-commerce/online shop × physical shops).
//
// `channel` filters the sales ledger the report reads:
//   - 'physical' — the POS Sale ledger (in-store, wholesale, outreach — the
//     money that went through tills);
//   - 'online' — the ShopOrder ledger (orders placed on the online shop,
//     excluding cancelled — demand + payable totals, same definitions as the
//     e-commerce analytics Overview: net = items + snapshotted delivery fee −
//     snapshotted coupon discount − snapshotted promotion savings);
//   - 'all' (default) — both side by side, with a channel-split meta for the
//     share donut.
// Branch scoping: physical sales by their branch; online orders by their
// PICKUP branch (delivery orders span branches, so they only appear in the
// all-branches view — documented in the UI, never silently).
// ===========================================================================
const CHANNELS = ['all', 'online', 'physical'] as const;
type Channel = (typeof CHANNELS)[number];

/** The online channel's day-keyed aggregates (placed orders, honest math). */
async function onlineDailyRows(
  orgId: string,
  from: Date | undefined,
  to: Date | undefined,
  branchId: string | null
): Promise<Map<string, { orders: number; items: number; gross: number; discounts: number; promos: number; deliveryFees: number; net: number; pickup: number; delivery: number }>> {
  const rowsRaw = await db.$queryRaw`
    SELECT to_char(o."createdAt", 'YYYY-MM-DD') AS day,
           COUNT(*) AS orders,
           COALESCE(SUM(o."itemCount"), 0) AS items,
           COALESCE(SUM(o."itemsTotal"), 0) AS gross,
           COALESCE(SUM(o."discountAmount"), 0) AS discounts,
           COALESCE(SUM(o."promotionDiscount"), 0) AS promos,
           COALESCE(SUM(o."deliveryFee"), 0) AS delivery_fees,
           COALESCE(SUM(GREATEST(0, o."itemsTotal" + GREATEST(0, o."deliveryFee") - GREATEST(0, o."discountAmount") - COALESCE(o."promotionDiscount", 0))), 0) AS net,
           COALESCE(SUM(CASE WHEN o."fulfilment" = 'PICKUP' THEN 1 ELSE 0 END), 0) AS pickup,
           COALESCE(SUM(CASE WHEN o."fulfilment" = 'DELIVERY' THEN 1 ELSE 0 END), 0) AS delivery
    FROM "ShopOrder" o
    WHERE o."orgId" = ${orgId} AND o."status" != 'CANCELLED'
      AND o."createdAt" >= ${from ?? new Date(0)} AND o."createdAt" <= ${to ?? new Date('2999-01-01')}
      ${branchId ? Prisma.sql`AND o."branchId" = ${branchId}` : Prisma.empty}
    GROUP BY 1
    ORDER BY 1 ASC`;
  const out = new Map<string, { orders: number; items: number; gross: number; discounts: number; promos: number; deliveryFees: number; net: number; pickup: number; delivery: number }>();
  for (const r of rowsRaw as any[]) {
    out.set(r.day, {
      orders: num(r.orders), items: num(r.items), gross: num(r.gross), discounts: num(r.discounts),
      promos: num(r.promos), deliveryFees: num(r.delivery_fees), net: num(r.net),
      pickup: num(r.pickup), delivery: num(r.delivery),
    });
  }
  return out;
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

  // Task 58 — the channel filter (which sales ledger the report reads). Only
  // the sales-ledger reports honor it; stock reports (valuation, expiring,
  // slow moving) and the cashier ranking are in-store concepts and simply
  // ignore it (the UI hides the control for them).
  const channelRaw = (sp.get('channel') ?? 'all') as Channel;
  const channel: Channel = (CHANNELS as readonly string[]).includes(channelRaw) ? channelRaw : 'all';

  const meta: Record<string, unknown> = {
    type, from: from?.toISOString() ?? null, to: to?.toISOString() ?? null,
    branchId, days, timezone: org?.timezone ?? 'Africa/Accra', channel,
  };

  // ---------------------------------------------------------------------------------
  if (type === 'sales_summary') {
    const saleStatus = ['COMPLETED', 'PARTIALLY_RETURNED', 'RETURNED'];

    // Task 58 — ONLINE variant: the online shop's own daily ledger (placed,
    // non-cancelled orders). Columns are the shop's honest money: items,
    // coupon savings, promotion savings, delivery fees and the payable net.
    if (channel === 'online') {
      const byDay = await onlineDailyRows(orgId, from, to, branchId);
      const rows = [...byDay.entries()].map(([day, r]) => ({
        date: day, orders: r.orders, items: r.items, gross: r.gross,
        discounts: r.discounts, promoSavings: r.promos, deliveryFees: r.deliveryFees,
        pickup: r.pickup, delivery: r.delivery, net: r.net,
      }));
      const columns: ReportColumn[] = [
        { key: 'date', label: 'Date', kind: 'date', summarize: false },
        { key: 'orders', label: 'Orders', kind: 'qty' },
        { key: 'items', label: 'Items', kind: 'qty' },
        { key: 'gross', label: 'Items Value', kind: 'money' },
        { key: 'discounts', label: 'Coupon Savings', kind: 'money' },
        { key: 'promoSavings', label: 'Promo Savings', kind: 'money' },
        { key: 'deliveryFees', label: 'Delivery Fees', kind: 'money' },
        { key: 'pickup', label: 'Pickups', kind: 'qty' },
        { key: 'delivery', label: 'Deliveries', kind: 'qty' },
        { key: 'net', label: 'Net Payable', kind: 'money' },
      ];
      const totalsRow = {
        orders: rows.reduce((s, r) => s + r.orders, 0), pickup: rows.reduce((s, r) => s + r.pickup, 0),
        delivery: rows.reduce((s, r) => s + r.delivery, 0),
      };
      return {
        type, title: 'Sales Summary — Online Shop', columns, rows, totals: computeTotals(columns, rows),
        meta: {
          ...meta,
          fulfilment: { PICKUP: totalsRow.pickup, DELIVERY: totalsRow.delivery },
          channels: { online: { net: rows.reduce((s, r) => s + r.net, 0), orders: totalsRow.orders } },
        },
      };
    }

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
        SELECT to_char(r."createdAt", 'YYYY-MM-DD') AS day, COUNT(*) AS "returnsCount", COALESCE(SUM(r."refundTotal"), 0) AS returns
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

    // Task 58 — PHYSICAL: exactly the historical summary. ALL: both channels
    // side by side per day + the combined net (the channel-split meta drives
    // the In-store vs Online share donut in the UI).
    if (channel === 'physical') {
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
      return {
        type, title: 'Sales Summary — In-store', columns, rows, totals: computeTotals(columns, rows),
        meta: {
          ...meta,
          channels: { physical: { net: rows.reduce((s, r) => s + r.net, 0), transactions: rows.reduce((s, r) => s + r.transactions, 0) } },
        },
      };
    }

    // channel === 'all' — merged day rows with both channels side by side.
    const online = await onlineDailyRows(orgId, from, to, branchId);
    const days = new Set([...byDay.keys(), ...online.keys()]);
    const rows = [...days].sort().map((day) => {
      const p = byDay.get(day) ?? { transactions: 0, gross: 0, discounts: 0, returns: 0, returnsCount: 0, tax: 0 };
      const o = online.get(day) ?? { orders: 0, net: 0, discounts: 0, promos: 0, gross: 0, items: 0, deliveryFees: 0, pickup: 0, delivery: 0 };
      const inStoreNet = p.gross - p.returns;
      return {
        date: day,
        inStoreTx: p.transactions,
        inStoreGross: p.gross,
        inStoreReturns: p.returns,
        inStoreNet,
        onlineOrders: o.orders,
        onlineNet: o.net,
        discounts: p.discounts + o.discounts + o.promos,
        tax: p.tax,
        net: inStoreNet + o.net,
      };
    });
    const columns: ReportColumn[] = [
      { key: 'date', label: 'Date', kind: 'date', summarize: false },
      { key: 'inStoreTx', label: 'In-store Tx', kind: 'qty' },
      { key: 'inStoreGross', label: 'In-store Gross', kind: 'money' },
      { key: 'inStoreReturns', label: 'In-store Returns', kind: 'money' },
      { key: 'inStoreNet', label: 'In-store Net', kind: 'money' },
      { key: 'onlineOrders', label: 'Online Orders', kind: 'qty' },
      { key: 'onlineNet', label: 'Online Net', kind: 'money' },
      { key: 'discounts', label: 'Discounts (both)', kind: 'money' },
      { key: 'tax', label: 'Tax (in-store)', kind: 'money' },
      { key: 'net', label: 'Combined Net', kind: 'money' },
    ];
    const physNet = rows.reduce((s, r) => s + r.inStoreNet, 0);
    const onlNet = rows.reduce((s, r) => s + r.onlineNet, 0);
    const onlVals = [...online.values()];
    return {
      type, title: 'Sales Summary — All Channels', columns, rows, totals: computeTotals(columns, rows),
      meta: {
        ...meta,
        fulfilment: {
          PICKUP: onlVals.reduce((s, d) => s + d.pickup, 0),
          DELIVERY: onlVals.reduce((s, d) => s + d.delivery, 0),
        },
        channels: {
          physical: { net: physNet, transactions: rows.reduce((s, r) => s + r.inStoreTx, 0) },
          online: { net: onlNet, orders: rows.reduce((s, r) => s + r.onlineOrders, 0) },
        },
      },
    };
  }

  // ---------------------------------------------------------------------------------
  if (type === 'sales_by_product') {
    // Task 58 — ONLINE: the online shop's own product ranking (items on
    // non-cancelled orders, priced at their snapshotted line totals).
    if (channel === 'online') {
      const [rowsRaw, countRows] = await Promise.all([
        db.$queryRaw`
          SELECT i."productId" AS id, i.name AS name, MAX(i.slug) AS slug,
                 COALESCE(SUM(i.quantity), 0) AS "qtySold",
                 COALESCE(SUM(i."lineTotal"), 0) AS revenue,
                 COUNT(DISTINCT i."orderId") AS orders
          FROM "ShopOrderItem" i
          JOIN "ShopOrder" o ON o.id = i."orderId"
          WHERE o."orgId" = ${orgId} AND o."status" != 'CANCELLED' AND i."productId" IS NOT NULL
            AND o."createdAt" >= ${from ?? new Date(0)} AND o."createdAt" <= ${to ?? new Date('2999-01-01')}
            ${branchId ? Prisma.sql`AND o."branchId" = ${branchId}` : Prisma.empty}
          GROUP BY i."productId", i.name
          ORDER BY revenue DESC
          LIMIT ${take} OFFSET ${skip}`,
        db.$queryRaw`
          SELECT COUNT(*) AS n FROM (
            SELECT i."productId"
            FROM "ShopOrderItem" i
            JOIN "ShopOrder" o ON o.id = i."orderId"
            WHERE o."orgId" = ${orgId} AND o."status" != 'CANCELLED' AND i."productId" IS NOT NULL
              AND o."createdAt" >= ${from ?? new Date(0)} AND o."createdAt" <= ${to ?? new Date('2999-01-01')}
              ${branchId ? Prisma.sql`AND o."branchId" = ${branchId}` : Prisma.empty}
            GROUP BY i."productId", i.name
          )`,
      ]);
      const rows = (rowsRaw as any[]).map((r) => ({
        id: r.id, name: r.name, sku: r.slug, qtySold: num(r.qtySold), revenue: num(r.revenue), orders: num(r.orders),
      }));
      const columns: ReportColumn[] = [
        { key: 'name', label: 'Product', kind: 'text', summarize: false },
        { key: 'sku', label: 'Shop Link', kind: 'text', summarize: false },
        { key: 'orders', label: 'Orders', kind: 'qty' },
        { key: 'qtySold', label: 'Qty Sold', kind: 'qty' },
        { key: 'revenue', label: 'Revenue', kind: 'money' },
      ];
      return {
        type, title: 'Sales by Product — Online Shop', columns, rows, totals: computeTotals(columns, rows),
        meta: { ...meta, total: num((countRows as any[])[0]?.n), page, pageSize },
      };
    }

    // Task 58 — ALL: both ledgers UNIONed per product with per-channel splits.
    if (channel === 'all') {
      const rowsRaw = await db.$queryRaw`
        SELECT id, MAX(name) AS name, MAX(sku) AS sku,
               SUM("inStoreQty") AS "inStoreQty", SUM("inStoreRevenue") AS "inStoreRevenue",
               SUM("onlineQty") AS "onlineQty", SUM("onlineRevenue") AS "onlineRevenue",
               SUM("qtySold") AS "qtySold", SUM(revenue) AS revenue
        FROM (
          SELECT l."productId" AS id, l."productName" AS name, l.sku AS sku,
                 SUM(l.qty) AS "inStoreQty", SUM(l."lineTotal") AS "inStoreRevenue",
                 0 AS "onlineQty", 0 AS "onlineRevenue",
                 SUM(l.qty) AS "qtySold", SUM(l."lineTotal") AS revenue
          FROM "SaleLine" l
          JOIN "Sale" s ON s.id = l."saleId"
          WHERE s."orgId" = ${orgId} AND s."status" != 'VOID'
            AND s."createdAt" >= ${from ?? new Date(0)} AND s."createdAt" <= ${to ?? new Date('2999-01-01')}
            ${branchId ? Prisma.sql`AND s."branchId" = ${branchId}` : Prisma.empty}
          GROUP BY l."productId", l."productName", l.sku
          UNION ALL
          SELECT i."productId" AS id, i.name AS name, '' AS sku,
                 0 AS "inStoreQty", 0 AS "inStoreRevenue",
                 SUM(i.quantity) AS "onlineQty", SUM(i."lineTotal") AS "onlineRevenue",
                 SUM(i.quantity) AS "qtySold", SUM(i."lineTotal") AS revenue
          FROM "ShopOrderItem" i
          JOIN "ShopOrder" o ON o.id = i."orderId"
          WHERE o."orgId" = ${orgId} AND o."status" != 'CANCELLED' AND i."productId" IS NOT NULL
            AND o."createdAt" >= ${from ?? new Date(0)} AND o."createdAt" <= ${to ?? new Date('2999-01-01')}
            ${branchId ? Prisma.sql`AND o."branchId" = ${branchId}` : Prisma.empty}
          GROUP BY i."productId", i.name
        ) u
        GROUP BY id
        ORDER BY revenue DESC
        LIMIT ${take} OFFSET ${skip}`;
      const countRows = await db.$queryRaw`
        SELECT COUNT(*) AS n FROM (
          SELECT "productId" FROM "SaleLine" l
          JOIN "Sale" s ON s.id = l."saleId"
          WHERE s."orgId" = ${orgId} AND s."status" != 'VOID'
            AND s."createdAt" >= ${from ?? new Date(0)} AND s."createdAt" <= ${to ?? new Date('2999-01-01')}
            ${branchId ? Prisma.sql`AND s."branchId" = ${branchId}` : Prisma.empty}
          GROUP BY l."productId"
          UNION
          SELECT i."productId" FROM "ShopOrderItem" i
          JOIN "ShopOrder" o ON o.id = i."orderId"
          WHERE o."orgId" = ${orgId} AND o."status" != 'CANCELLED' AND i."productId" IS NOT NULL
            AND o."createdAt" >= ${from ?? new Date(0)} AND o."createdAt" <= ${to ?? new Date('2999-01-01')}
            ${branchId ? Prisma.sql`AND o."branchId" = ${branchId}` : Prisma.empty}
          GROUP BY i."productId"
        )`;
      const rows = (rowsRaw as any[]).map((r) => ({
        id: r.id, name: r.name, sku: r.sku,
        inStoreQty: num(r.inStoreQty), inStoreRevenue: num(r.inStoreRevenue),
        onlineQty: num(r.onlineQty), onlineRevenue: num(r.onlineRevenue),
        qtySold: num(r.qtySold), revenue: num(r.revenue),
      }));
      const columns: ReportColumn[] = [
        { key: 'name', label: 'Product', kind: 'text', summarize: false },
        { key: 'sku', label: 'SKU', kind: 'text', summarize: false },
        { key: 'inStoreQty', label: 'In-store Qty', kind: 'qty' },
        { key: 'inStoreRevenue', label: 'In-store Revenue', kind: 'money' },
        { key: 'onlineQty', label: 'Online Qty', kind: 'qty' },
        { key: 'onlineRevenue', label: 'Online Revenue', kind: 'money' },
        { key: 'qtySold', label: 'Total Qty', kind: 'qty' },
        { key: 'revenue', label: 'Total Revenue', kind: 'money' },
      ];
      return {
        type, title: 'Sales by Product — All Channels', columns, rows, totals: computeTotals(columns, rows),
        meta: { ...meta, total: num((countRows as any[])[0]?.n), page, pageSize },
      };
    }

    const [rowsRaw, countRows] = await Promise.all([
      db.$queryRaw`
        SELECT l."productId" AS id, l."productName" AS name, l.sku AS sku,
               COALESCE(SUM(l.qty), 0) AS "qtySold",
               COALESCE(SUM(l."lineTotal"), 0) AS revenue,
               COALESCE(SUM(l."qtyReturned"), 0) AS "returnsQty"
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
      type, title: 'Sales by Product — In-store', columns, rows, totals: computeTotals(columns, rows),
      meta: { ...meta, total: num((countRows as any[])[0]?.n), page, pageSize },
    };
  }

  // ---------------------------------------------------------------------------------
  if (type === 'sales_by_category') {
    // Task 58 — ONLINE: the online shop's category split (via the product's
    // category at sale time, exactly like the in-store report).
    if (channel === 'online') {
      const rowsRaw = await db.$queryRaw`
        SELECT COALESCE(parent.name || ' › ' || c.name, c.name, 'Uncategorised') AS category,
               COALESCE(SUM(i.quantity), 0) AS qty,
               COALESCE(SUM(i."lineTotal"), 0) AS revenue
        FROM "ShopOrderItem" i
        JOIN "ShopOrder" o ON o.id = i."orderId"
        LEFT JOIN "Product" p ON p.id = i."productId"
        LEFT JOIN "Category" c ON c.id = p."categoryId"
        LEFT JOIN "Category" parent ON parent.id = c."parentId"
        WHERE o."orgId" = ${orgId} AND o."status" != 'CANCELLED' AND i."productId" IS NOT NULL
          AND o."createdAt" >= ${from ?? new Date(0)} AND o."createdAt" <= ${to ?? new Date('2999-01-01')}
          ${branchId ? Prisma.sql`AND o."branchId" = ${branchId}` : Prisma.empty}
        GROUP BY 1
        ORDER BY revenue DESC`;
      const rows = (rowsRaw as any[]).map((r) => ({ category: r.category ?? 'Uncategorised', qty: num(r.qty), revenue: num(r.revenue) }));
      const columns: ReportColumn[] = [
        { key: 'category', label: 'Category', kind: 'text', summarize: false },
        { key: 'qty', label: 'Units Sold', kind: 'qty' },
        { key: 'revenue', label: 'Revenue', kind: 'money' },
      ];
      return { type, title: 'Sales by Category — Online Shop', columns, rows, totals: computeTotals(columns, rows), meta };
    }

    // Task 58 — ALL: both ledgers UNIONed per category with per-channel splits.
    if (channel === 'all') {
      const rowsRaw = await db.$queryRaw`
        SELECT category,
               SUM("inStoreQty") AS "inStoreQty", SUM("inStoreRevenue") AS "inStoreRevenue",
               SUM("onlineQty") AS "onlineQty", SUM("onlineRevenue") AS "onlineRevenue",
               SUM(qty) AS qty, SUM(revenue) AS revenue
        FROM (
          SELECT COALESCE(parent.name || ' › ' || c.name, c.name, 'Uncategorised') AS category,
                 SUM(l.qty) AS "inStoreQty", SUM(l."lineTotal") AS "inStoreRevenue",
                 0 AS "onlineQty", 0 AS "onlineRevenue",
                 SUM(l.qty) AS qty, SUM(l."lineTotal") AS revenue
          FROM "SaleLine" l
          JOIN "Sale" s ON s.id = l."saleId"
          LEFT JOIN "Product" p ON p.id = l."productId"
          LEFT JOIN "Category" c ON c.id = p."categoryId"
          LEFT JOIN "Category" parent ON parent.id = c."parentId"
          WHERE s."orgId" = ${orgId} AND s."status" != 'VOID'
            AND s."createdAt" >= ${from ?? new Date(0)} AND s."createdAt" <= ${to ?? new Date('2999-01-01')}
            ${branchId ? Prisma.sql`AND s."branchId" = ${branchId}` : Prisma.empty}
          GROUP BY 1
          UNION ALL
          SELECT COALESCE(parent.name || ' › ' || c.name, c.name, 'Uncategorised') AS category,
                 0 AS "inStoreQty", 0 AS "inStoreRevenue",
                 SUM(i.quantity) AS "onlineQty", SUM(i."lineTotal") AS "onlineRevenue",
                 SUM(i.quantity) AS qty, SUM(i."lineTotal") AS revenue
          FROM "ShopOrderItem" i
          JOIN "ShopOrder" o ON o.id = i."orderId"
          LEFT JOIN "Product" p ON p.id = i."productId"
          LEFT JOIN "Category" c ON c.id = p."categoryId"
          LEFT JOIN "Category" parent ON parent.id = c."parentId"
          WHERE o."orgId" = ${orgId} AND o."status" != 'CANCELLED' AND i."productId" IS NOT NULL
            AND o."createdAt" >= ${from ?? new Date(0)} AND o."createdAt" <= ${to ?? new Date('2999-01-01')}
            ${branchId ? Prisma.sql`AND o."branchId" = ${branchId}` : Prisma.empty}
          GROUP BY 1
        ) u
        GROUP BY category
        ORDER BY revenue DESC`;
      const rows = (rowsRaw as any[]).map((r) => ({
        category: r.category ?? 'Uncategorised',
        inStoreQty: num(r.inStoreQty), inStoreRevenue: num(r.inStoreRevenue),
        onlineQty: num(r.onlineQty), onlineRevenue: num(r.onlineRevenue),
        qty: num(r.qty), revenue: num(r.revenue),
      }));
      const columns: ReportColumn[] = [
        { key: 'category', label: 'Category', kind: 'text', summarize: false },
        { key: 'inStoreQty', label: 'In-store Units', kind: 'qty' },
        { key: 'inStoreRevenue', label: 'In-store Revenue', kind: 'money' },
        { key: 'onlineQty', label: 'Online Units', kind: 'qty' },
        { key: 'onlineRevenue', label: 'Online Revenue', kind: 'money' },
        { key: 'qty', label: 'Total Units', kind: 'qty' },
        { key: 'revenue', label: 'Total Revenue', kind: 'money' },
      ];
      return { type, title: 'Sales by Category — All Channels', columns, rows, totals: computeTotals(columns, rows), meta };
    }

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
    return { type, title: 'Sales by Category — In-store', columns, rows, totals: computeTotals(columns, rows), meta };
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
    return { type, title: 'Sales by Cashier — In-store', columns, rows, totals: computeTotals(columns, rows), meta };
  }

  // ---------------------------------------------------------------------------------
  if (type === 'sales_by_payment') {
    // Task 58 — ONLINE: the online shop's payment mix — orders by method with
    // the payable amounts and honest paid/unpaid counts (gateway-verified for
    // PAYSTACK; COMPLETED asserts COD settled).
    if (channel === 'online') {
      const rowsRaw = await db.$queryRaw`
        SELECT o."paymentMethod" AS method,
               COUNT(*) AS orders,
               COALESCE(SUM(GREATEST(0, o."itemsTotal" + GREATEST(0, o."deliveryFee") - GREATEST(0, o."discountAmount") - COALESCE(o."promotionDiscount", 0))), 0) AS amount,
               COALESCE(SUM(CASE WHEN o."paymentStatus" = 'PAID' THEN 1 ELSE 0 END), 0) AS paid,
               COALESCE(SUM(CASE WHEN o."paymentStatus" != 'PAID' THEN 1 ELSE 0 END), 0) AS "pendingVerification"
        FROM "ShopOrder" o
        WHERE o."orgId" = ${orgId} AND o."status" != 'CANCELLED'
          AND o."createdAt" >= ${from ?? new Date(0)} AND o."createdAt" <= ${to ?? new Date('2999-01-01')}
          ${branchId ? Prisma.sql`AND o."branchId" = ${branchId}` : Prisma.empty}
        GROUP BY 1
        ORDER BY amount DESC`;
      const rows = (rowsRaw as any[]).map((r) => ({
        method: String(r.method) === 'PAYSTACK' ? 'Pay online (Paystack)' : 'Pay on collection/delivery',
        channel: 'Online shop',
        transactions: num(r.orders), amount: num(r.amount),
        paid: num(r.paid), pendingVerification: num(r.pendingVerification),
      }));
      const columns: ReportColumn[] = [
        { key: 'method', label: 'Method', kind: 'text', summarize: false },
        { key: 'transactions', label: 'Orders', kind: 'qty' },
        { key: 'amount', label: 'Payable Amount', kind: 'money' },
        { key: 'paid', label: 'Paid', kind: 'qty' },
        { key: 'pendingVerification', label: 'Not yet Paid', kind: 'qty' },
      ];
      return { type, title: 'Payments Mix — Online Shop', columns, rows, totals: computeTotals(columns, rows), meta };
    }

    // Task 58 — ALL: both payment ledgers side by side with a channel column.
    if (channel === 'all') {
      const rowsRaw = await db.$queryRaw`
        SELECT method, 'In-store' AS channel, transactions, amount, "pendingVerification" FROM (
          SELECT sp.method,
                 COUNT(*) AS transactions,
                 COALESCE(SUM(sp.amount), 0) AS amount,
                 COALESCE(SUM(CASE WHEN sp.status = 'PENDING_VERIFICATION' THEN 1 ELSE 0 END), 0) AS "pendingVerification"
          FROM "SalePayment" sp
          JOIN "Sale" s ON s.id = sp."saleId"
          WHERE s."orgId" = ${orgId} AND s."status" != 'VOID'
            AND s."createdAt" >= ${from ?? new Date(0)} AND s."createdAt" <= ${to ?? new Date('2999-01-01')}
            ${branchId ? Prisma.sql`AND s."branchId" = ${branchId}` : Prisma.empty}
          GROUP BY sp.method
        ) pos
        UNION ALL
        SELECT method, 'Online shop' AS channel, transactions, amount, "pendingVerification" FROM (
          SELECT CASE WHEN o."paymentMethod" = 'PAYSTACK' THEN 'Pay online (Paystack)' ELSE 'Pay on collection/delivery' END AS method,
                 COUNT(*) AS transactions,
                 COALESCE(SUM(GREATEST(0, o."itemsTotal" + GREATEST(0, o."deliveryFee") - GREATEST(0, o."discountAmount") - COALESCE(o."promotionDiscount", 0))), 0) AS amount,
                 COALESCE(SUM(CASE WHEN o."paymentStatus" != 'PAID' THEN 1 ELSE 0 END), 0) AS "pendingVerification"
          FROM "ShopOrder" o
          WHERE o."orgId" = ${orgId} AND o."status" != 'CANCELLED'
            AND o."createdAt" >= ${from ?? new Date(0)} AND o."createdAt" <= ${to ?? new Date('2999-01-01')}
            ${branchId ? Prisma.sql`AND o."branchId" = ${branchId}` : Prisma.empty}
          GROUP BY 1
        ) onl
        ORDER BY amount DESC`;
      const rows = (rowsRaw as any[]).map((r) => ({
        method: String(r.method), channel: String(r.channel),
        transactions: num(r.transactions), amount: num(r.amount), pendingVerification: num(r.pendingVerification),
      }));
      const columns: ReportColumn[] = [
        { key: 'method', label: 'Method', kind: 'text', summarize: false },
        { key: 'channel', label: 'Channel', kind: 'text', summarize: false },
        { key: 'transactions', label: 'Payments / Orders', kind: 'qty' },
        { key: 'amount', label: 'Amount', kind: 'money' },
        { key: 'pendingVerification', label: 'Pending', kind: 'qty' },
      ];
      return { type, title: 'Payments Mix — All Channels', columns, rows, totals: computeTotals(columns, rows), meta };
    }

    const rowsRaw = await db.$queryRaw`
      SELECT sp.method,
             COUNT(*) AS transactions,
             COALESCE(SUM(sp.amount), 0) AS amount,
             COALESCE(SUM(CASE WHEN sp.status = 'PENDING_VERIFICATION' THEN 1 ELSE 0 END), 0) AS "pendingVerification"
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
    return { type, title: 'Payments Mix — In-store', columns, rows, totals: computeTotals(columns, rows), meta };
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
        SELECT p.id, p.name, p.sku, p."costPrice", COALESCE(SUM(b.quantity), 0) AS "onHand",
               COALESCE(SUM(b.quantity), 0) * p."costPrice" AS value
        FROM "Product" p
        LEFT JOIN "InventoryBalance" b ON b."productId" = p.id ${locFilter}
        WHERE p."orgId" = ${orgId} AND p."isActive" = TRUE AND p."trackStock" = TRUE
        GROUP BY p.id, p.name, p.sku, p."costPrice"
        ORDER BY value DESC, p.name ASC
        LIMIT 100`,
      db.$queryRaw`
        SELECT COALESCE(SUM(b.quantity * p."costPrice"), 0) AS "totalValue",
               COALESCE(SUM(b.quantity), 0) AS "totalUnits"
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
             COALESCE(sb."costPrice", p."costPrice") AS "unitCost", sl.name AS location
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
      SELECT p.id, p.name, p.sku, COALESCE(stock."onHand", 0) AS "onHand", last."lastSaleAt"
      FROM "Product" p
      LEFT JOIN (SELECT b."productId", SUM(b.quantity) AS "onHand" FROM "InventoryBalance" b GROUP BY b."productId") stock
        ON stock."productId" = p.id
      LEFT JOIN (
        SELECT l."productId", MAX(s."createdAt") AS "lastSaleAt"
        FROM "SaleLine" l JOIN "Sale" s ON s.id = l."saleId"
        WHERE s."orgId" = ${orgId} AND s."status" != 'VOID'
        GROUP BY l."productId"
      ) last ON last."productId" = p.id
      WHERE p."orgId" = ${orgId} AND p."isActive" = TRUE AND p."trackStock" = TRUE
        AND COALESCE(stock."onHand", 0) > 0
        AND p.id NOT IN (
          SELECT l."productId" FROM "SaleLine" l
          JOIN "Sale" s ON s.id = l."saleId"
          WHERE s."orgId" = ${orgId} AND s."status" != 'VOID' AND s."createdAt" >= ${since}
        )
      ORDER BY "onHand" DESC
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
  // Task 58 — customer_analytics grew channel-aware: the physical Customer
  // ledger, the online ShopCustomer ledger, or both side by side.
  if (type === 'customer_analytics' && channel === 'online') {
    const [spendRowsRaw, newCount, totalCount] = await Promise.all([
      db.$queryRaw`
        SELECT c.id, c.name, c.email, COUNT(o.id) AS orders,
               COALESCE(SUM(GREATEST(0, o."itemsTotal" + GREATEST(0, o."deliveryFee") - GREATEST(0, o."discountAmount") - COALESCE(o."promotionDiscount", 0))), 0) AS spend
        FROM "ShopOrder" o
        JOIN "ShopCustomer" c ON c.id = o."customerId"
        WHERE o."orgId" = ${orgId} AND o."status" != 'CANCELLED' AND o."customerId" IS NOT NULL
          AND o."createdAt" >= ${from ?? new Date(0)} AND o."createdAt" <= ${to ?? new Date('2999-01-01')}
          ${branchId ? Prisma.sql`AND o."branchId" = ${branchId}` : Prisma.empty}
        GROUP BY c.id, c.name, c.email
        ORDER BY spend DESC`,
      db.shopCustomer.count({
        where: { orgId, createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } },
      }),
      db.shopCustomer.count({ where: { orgId } }),
    ]);
    const spend = (spendRowsRaw as any[]).map((r) => ({ id: r.id, name: r.name, email: r.email, orders: num(r.orders), spend: num(r.spend) }));
    const buyers = spend.length;
    const repeatCustomers = spend.filter((c) => c.orders >= 2).length;
    const totalSpend = spend.reduce((sum, c) => sum + c.spend, 0);
    const top10 = spend.slice(0, 10);
    const columns: ReportColumn[] = [
      { key: 'name', label: 'Customer', kind: 'text', summarize: false },
      { key: 'email', label: 'Email', kind: 'text', summarize: false },
      { key: 'orders', label: 'Orders', kind: 'qty' },
      { key: 'spend', label: 'Total Spend', kind: 'money' },
    ];
    return {
      type, title: 'Customer Analytics — Online Shop',
      columns, rows: top10, totals: computeTotals(columns, top10),
      meta: {
        ...meta,
        summary: {
          customersWithPurchases: buyers,
          repeatCustomers,
          newCustomers: newCount,
          totalCustomers: totalCount,
          avgSpendPerCustomer: buyers > 0 ? Math.round(totalSpend / buyers) : 0,
          totalSpend,
        },
      },
    };
  }
  if (type === 'customer_analytics' && channel === 'all') {
    const [physRowsRaw, onlRowsRaw, physNewCount, physTotalCount, onlNewCount, onlTotalCount] = await Promise.all([
      db.$queryRaw`
        SELECT c.id, c.name, COUNT(s.id) AS sales, COALESCE(SUM(s.total), 0) AS spend
        FROM "Sale" s
        JOIN "Customer" c ON c.id = s."customerId"
        WHERE s."orgId" = ${orgId} AND s."status" != 'VOID' AND s."customerId" IS NOT NULL
          AND s."createdAt" >= ${from ?? new Date(0)} AND s."createdAt" <= ${to ?? new Date('2999-01-01')}
          ${branchId ? Prisma.sql`AND s."branchId" = ${branchId}` : Prisma.empty}
        GROUP BY c.id, c.name
        ORDER BY spend DESC`,
      db.$queryRaw`
        SELECT c.id, c.name, COUNT(o.id) AS orders,
               COALESCE(SUM(GREATEST(0, o."itemsTotal" + GREATEST(0, o."deliveryFee") - GREATEST(0, o."discountAmount") - COALESCE(o."promotionDiscount", 0))), 0) AS spend
        FROM "ShopOrder" o
        JOIN "ShopCustomer" c ON c.id = o."customerId"
        WHERE o."orgId" = ${orgId} AND o."status" != 'CANCELLED' AND o."customerId" IS NOT NULL
          AND o."createdAt" >= ${from ?? new Date(0)} AND o."createdAt" <= ${to ?? new Date('2999-01-01')}
          ${branchId ? Prisma.sql`AND o."branchId" = ${branchId}` : Prisma.empty}
        GROUP BY c.id, c.name
        ORDER BY spend DESC`,
      db.customer.count({
        where: { orgId, createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } },
      }),
      db.customer.count({ where: { orgId } }),
      db.shopCustomer.count({
        where: { orgId, createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } },
      }),
      db.shopCustomer.count({ where: { orgId } }),
    ]);
    const phys = (physRowsRaw as any[]).map((r) => ({ id: r.id, name: r.name, channel: 'In-store', sales: num(r.sales), orders: num(r.sales), spend: num(r.spend) }));
    const onl = (onlRowsRaw as any[]).map((r) => ({ id: r.id, name: r.name, channel: 'Online shop', sales: num(r.orders), orders: num(r.orders), spend: num(r.spend) }));
    const rows = [...phys, ...onl].sort((a, b) => b.spend - a.spend).slice(0, 10)
      .map((c) => ({ name: c.name, channel: c.channel, sales: c.sales, spend: c.spend }));
    const columns: ReportColumn[] = [
      { key: 'name', label: 'Customer', kind: 'text', summarize: false },
      { key: 'channel', label: 'Channel', kind: 'text', summarize: false },
      { key: 'sales', label: 'Purchases / Orders', kind: 'qty' },
      { key: 'spend', label: 'Total Spend', kind: 'money' },
    ];
    const physRepeat = phys.filter((c) => c.sales >= 2).length;
    const physSpend = phys.reduce((s, c) => s + c.spend, 0);
    const onlRepeat = onl.filter((c) => c.orders >= 2).length;
    const onlSpend = onl.reduce((s, c) => s + c.spend, 0);
    return {
      type, title: 'Customer Analytics — All Channels',
      columns, rows, totals: computeTotals(columns, rows),
      meta: {
        ...meta,
        summary: {
          physical: {
            customersWithPurchases: phys.length,
            repeatCustomers: physRepeat,
            newCustomers: physNewCount,
            totalCustomers: physTotalCount,
            avgSpendPerCustomer: phys.length > 0 ? Math.round(physSpend / phys.length) : 0,
            totalSpend: physSpend,
          },
          online: {
            customersWithPurchases: onl.length,
            repeatCustomers: onlRepeat,
            newCustomers: onlNewCount,
            totalCustomers: onlTotalCount,
            avgSpendPerCustomer: onl.length > 0 ? Math.round(onlSpend / onl.length) : 0,
            totalSpend: onlSpend,
          },
        },
      },
    };
  }
  // customer_analytics (physical — the historical view)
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
    type, title: 'Customer Analytics — In-store',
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
