// Repent Enterprise — central receipt print queue.
// Shops without a thermal printer (Storefront.receiptPrinting = CENTRAL) have
// every completed sale queued here. The main shop prints the pending receipts
// in one batch through the Receipt Print Center; a shop that later connects
// its own printer drains its own queue the same way. Printing a receipt never
// deletes it — items flip to PRINTED and stay in the history for reprints.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';

// Everything the browser/ESC-POS receipt builders need for one receipt.
type ReceiptPayload = {
  id: string; code: string; createdAt: Date; subtotal: number; discountTotal: number;
  taxTotal: number; total: number; changeDue: number; loyaltyPointsEarned: number;
  note: string | null;
  lines: { productName: string; sku: string; qty: number; unitPrice: number; discount: number; lineTotal: number }[];
  payments: { method: string; amount: number; tendered: number | null; reference: string | null }[];
  branch: { name: string; address: string | null; phone: string | null };
  storefront: { name: string } | null;
  user: { name: string };
  customer: { name: string } | null;
  org: { name: string; receiptFooter: string | null; taxInclusive: boolean; currencySymbol: string };
};

function receiptPayload(sale: ReceiptPayload) {
  return {
    id: sale.id, code: sale.code, createdAt: sale.createdAt,
    subtotal: sale.subtotal, discountTotal: sale.discountTotal, taxTotal: sale.taxTotal,
    total: sale.total, changeDue: sale.changeDue, pointsEarned: sale.loyaltyPointsEarned,
    note: sale.note,
    lines: sale.lines.map((l) => ({ productName: l.productName, sku: l.sku, qty: l.qty, unitPrice: l.unitPrice, discount: l.discount, lineTotal: l.lineTotal })),
    payments: sale.payments.map((p) => ({ method: p.method, amount: p.amount, tendered: p.tendered, reference: p.reference })),
    branch: { name: sale.branch.name, address: sale.branch.address, phone: sale.branch.phone },
    storefront: sale.storefront ? { name: sale.storefront.name } : null,
    user: { name: sale.user.name },
    customer: sale.customer ? { name: sale.customer.name } : null,
    org: { name: sale.org.name, receiptFooter: sale.org.receiptFooter, taxInclusive: sale.org.taxInclusive, currencySymbol: sale.org.currencySymbol },
  };
}

export const GET = route({ permission: 'sales.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const sp = ctx.searchParams;
  const status = sp.get('status') === 'PRINTED' ? 'PRINTED' : sp.get('status') === 'ALL' ? null : 'PENDING';
  const storefrontId = sp.get('storefrontId')?.trim() || null;
  const branchId = sp.get('branchId')?.trim() || null;
  const withSales = sp.get('withSales') === 'true';
  const limit = Math.min(200, Math.max(1, parseInt(sp.get('limit') || '60', 10) || 60));

  // Scoping — mirrors the storefronts module:
  //  · shop-bound users (cashiers) are locked to their own shop's queue;
  //  · branch-bound users see their branch;
  //  · org-wide users (super admin) see every branch — that is the point of a
  //    central printer serving the whole business.
  const whereBase = {
    orgId,
    ...(status ? { status } : {}),
    ...(ctx.user.storefrontId ? { storefrontId: ctx.user.storefrontId } : {}),
    ...(ctx.user.branchId ? { branchId: ctx.user.branchId } : {}),
    ...(branchId && !ctx.user.branchId ? { branchId } : {}),
    ...(storefrontId && !ctx.user.storefrontId ? { storefrontId } : {}),
  };

  const [rows, pendingByShop, shopsCentral] = await Promise.all([
    db.receiptQueueItem.findMany({
      where: whereBase,
      orderBy: [{ createdAt: 'desc' }],
      take: limit,
      include: {
        printedBy: { select: { name: true } },
        sale: {
          select: {
            id: true, code: true, createdAt: true, status: true, channel: true, total: true,
            subtotal: true, discountTotal: true, taxTotal: true, changeDue: true,
            loyaltyPointsEarned: true, note: true,
            branch: { select: { name: true, address: true, phone: true } },
            storefront: { select: { name: true } },
            user: { select: { name: true } },
            org: { select: { name: true, receiptFooter: true, taxInclusive: true, currencySymbol: true } },
            lines: { select: { productName: true, sku: true, qty: true, unitPrice: true, discount: true, lineTotal: true } },
            payments: { select: { method: true, amount: true, tendered: true, reference: true } },
            customer: { select: { name: true } },
          },
        },
      },
    }),
    db.receiptQueueItem.groupBy({
      by: ['storefrontId'],
      where: { orgId, status: 'PENDING', ...(ctx.user.storefrontId ? { storefrontId: ctx.user.storefrontId } : {}), ...(ctx.user.branchId ? { branchId: ctx.user.branchId } : {}) },
      _count: { _all: true },
    }),
    db.storefront.findMany({
      where: { orgId, isActive: true, receiptPrinting: 'CENTRAL', ...(ctx.user.storefrontId ? { id: ctx.user.storefrontId } : {}), ...(ctx.user.branchId ? { branchId: ctx.user.branchId } : {}) },
      select: { id: true, name: true, branch: { select: { name: true } } },
      orderBy: { name: 'asc' },
    }),
  ]);

  const pendingMap = new Map(pendingByShop.map((r) => [r.storefrontId as string, r._count._all]));

  return {
    items: rows.map((q) => ({
      id: q.id,
      status: q.status,
      createdAt: q.createdAt,
      printedAt: q.printedAt,
      printedBy: q.printedBy?.name ?? null,
      sale: {
        id: q.sale.id, code: q.sale.code, createdAt: q.sale.createdAt,
        status: q.sale.status, channel: q.sale.channel, total: q.sale.total,
        branchName: q.sale.branch.name,
        storefrontName: q.sale.storefront?.name ?? null,
        cashierName: q.sale.user.name,
        ...(withSales && q.sale.status !== 'VOID' ? { receipt: receiptPayload(q.sale) } : {}),
      },
    })),
    pendingByShop: shopsCentral.map((s) => ({ id: s.id, name: s.name, branchName: s.branch.name, pending: pendingMap.get(s.id) ?? 0 })),
    scope: { shopLocked: !!ctx.user.storefrontId, branchLocked: !!ctx.user.branchId },
  };
});

const printSchema = z.object({
  ids: z.array(z.string().min(1)).min(1, 'Select at least one receipt.').max(200),
});

// Mark queue items as printed (after dispatching them to the printer, or to
// dismiss items handled some other way). Idempotent: already-printed items are
// simply skipped, never re-opened.
export const POST = route({ permission: 'sales.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const input = validate(printSchema, ctx.body);

  // Scoping guard: a shop-bound cashier may only touch their own shop's queue.
  const items = await db.receiptQueueItem.findMany({
    where: { id: { in: input.ids }, orgId },
    include: { sale: { select: { code: true } } },
  });
  if (items.length === 0) throw new ApiError(404, 'NOT_FOUND', 'No matching receipts in the queue.');
  for (const it of items) {
    if (ctx.user.storefrontId && it.storefrontId !== ctx.user.storefrontId) {
      throw new ApiError(403, 'FORBIDDEN', 'You can only manage your own shop\'s receipts.');
    }
    if (ctx.user.branchId && it.branchId !== ctx.user.branchId) {
      throw new ApiError(403, 'BRANCH_FORBIDDEN', 'You can only manage receipts within your branch.');
    }
  }

  const now = new Date();
  const res = await db.receiptQueueItem.updateMany({
    where: { id: { in: input.ids }, orgId, status: 'PENDING' },
    data: { status: 'PRINTED', printedAt: now, printedById: ctx.user.id },
  });

  if (res.count > 0) {
    await audit({
      orgId,
      branchId: items[0].branchId,
      userId: ctx.user.id,
      action: 'receiptqueue.printed',
      entityType: 'ReceiptQueueItem',
      entityId: items[0].id,
      meta: { count: res.count, receipts: items.slice(0, 50).map((i) => i.sale.code) },
    });
  }

  return { marked: res.count };
});
