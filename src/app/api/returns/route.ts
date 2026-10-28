// Repent Enterprise — returns & exchanges: paginated list + atomic return
// processing (refund validation, stock restock/damage, register cash, loyalty
// reversal, double-entry journal, credit notes). Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit, resolveBranchScope, pagination, listResponse } from '@/lib/api';
import { db } from '@/lib/db';
import { nextCode } from '@/lib/numbering';
import { applyStockMovement } from '@/lib/inventory';
import { postReturnJournal } from '@/lib/accounting';
import { SALE_RETURN_CONDITIONS, REFUND_METHODS } from '@/lib/types';
import { Prisma } from '@prisma/client';

function parseDate(v: string | null, endOfDay = false): Date | undefined {
  if (!v) return undefined;
  const iso = v.length === 10 ? `${v}T${endOfDay ? '23:59:59.999' : '00:00:00'}` : v;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? undefined : d;
}

export const GET = route({ permission: 'sales.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const sp = ctx.searchParams;
  const { page, pageSize, take, skip } = pagination(sp);

  const q = sp.get('q')?.trim() ?? '';
  const saleId = sp.get('saleId')?.trim() ?? '';
  const from = parseDate(sp.get('dateFrom'));
  const to = parseDate(sp.get('dateTo'), true);
  const branchScope = resolveBranchScope(ctx.user, sp.get('branchId')?.trim() || null);

  const where: Prisma.SaleReturnWhereInput = {
    orgId,
    ...(branchScope ? { branchId: branchScope } : {}),
    ...(q ? { OR: [{ code: { contains: q, mode: 'insensitive' } }, { sale: { code: { contains: q, mode: 'insensitive' } } }] } : {}),
    ...(saleId ? { saleId } : {}),
    ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
  };

  const [total, returns, totals] = await Promise.all([
    db.saleReturn.count({ where }),
    db.saleReturn.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take,
      include: {
        sale: { select: { id: true, code: true, customerId: true } },
        user: { select: { id: true, name: true } },
        approver: { select: { id: true, name: true } },
        lines: { include: { saleLine: { select: { productName: true, sku: true } } } },
      },
    }),
    db.saleReturn.aggregate({ where, _sum: { refundTotal: true } }),
  ]);

  const items = returns.map((r) => ({
    id: r.id,
    code: r.code,
    saleId: r.sale.id,
    saleCode: r.sale.code,
    createdAt: r.createdAt,
    refundTotal: r.refundTotal,
    refundMethod: r.refundMethod,
    reason: r.reason,
    status: r.status,
    userId: r.user?.id ?? null,
    userName: r.user?.name ?? null,
    approverId: r.approver?.id ?? null,
    approverName: r.approver?.name ?? null,
    restockQty: r.lines.filter((l) => l.restock).reduce((s, l) => s + l.qty, 0),
    lineCount: r.lines.length,
    lines: r.lines.map((l) => ({
      id: l.id,
      productName: l.saleLine?.productName ?? 'Unknown item',
      sku: l.saleLine?.sku ?? '',
      qty: l.qty,
      unitPrice: l.unitPrice,
      lineTotal: l.lineTotal,
      restock: l.restock,
      condition: l.condition,
    })),
  }));

  return {
    ...listResponse(items, total, page, pageSize),
    filteredRefundTotal: totals._sum.refundTotal ?? 0,
  };
});

// ---------------------------------------------------------------------------
// POST — process a return
// ---------------------------------------------------------------------------

const REFUND_APPROVAL_THRESHOLD = 20000; // GH₵ 200.00 in minor units

const lineSchema = z.object({
  saleLineId: z.string().min(1, 'A sale line is required.'),
  qty: z.number().int('Quantity must be a whole number.').positive('Quantity must be greater than zero.').max(1_000_000),
  restock: z.boolean(),
  condition: z.enum(SALE_RETURN_CONDITIONS),
});

const createSchema = z.object({
  saleId: z.string().min(1, 'A sale is required.'),
  lines: z.array(lineSchema).min(1, 'Add at least one line to return.'),
  reason: z.string().trim().min(4, 'Reason must be at least 4 characters.').max(500),
  refundMethod: z.enum(REFUND_METHODS),
});

export const POST = route({ permission: 'sales.refund' }, async (ctx) => {
  const input = validate(createSchema, ctx.body);
  const orgId = ctx.user.orgId!;
  const userId = ctx.user.id;

  const result = await db.$transaction(async (tx) => {
    // ---- a. Load + scope + status validation ----
    const sale = await tx.sale.findFirst({
      where: { id: input.saleId, orgId },
      include: {
        lines: true,
        payments: true,
        customer: { include: { loyaltyAccount: true } },
      },
    });
    if (!sale) throw new ApiError(404, 'NOT_FOUND', 'Sale not found.');
    if (ctx.user.branchId && sale.branchId !== ctx.user.branchId) {
      throw new ApiError(403, 'BRANCH_FORBIDDEN', 'You do not have access to this branch.');
    }
    if (sale.status !== 'COMPLETED' && sale.status !== 'PARTIALLY_RETURNED') {
      throw new ApiError(400, 'RETURN_NOT_ALLOWED', `Returns can only be processed on completed or partially-returned sales (this sale is ${sale.status.replaceAll('_', ' ').toLowerCase()}).`);
    }
    if (input.refundMethod === 'CREDIT_NOTE' && !sale.customerId) {
      throw new ApiError(400, 'CUSTOMER_REQUIRED', 'Credit note refunds require a customer attached to the sale.');
    }

    // ---- b. Validate lines, compute proportional refunds ----
    const lineById = new Map(sale.lines.map((l) => [l.id, l]));
    const seenLineIds = new Set<string>();
    const prepared: { sl: (typeof sale.lines)[number]; qty: number; restock: boolean; condition: string; lineRefund: number }[] = [];
    let refundTotal = 0;
    for (const rl of input.lines) {
      const sl = lineById.get(rl.saleLineId);
      if (!sl) throw new ApiError(400, 'LINE_INVALID', 'A return line does not belong to this sale.');
      if (seenLineIds.has(rl.saleLineId)) throw new ApiError(400, 'LINE_DUPLICATE', 'Each sale line can only appear once in a return.');
      seenLineIds.add(rl.saleLineId);
      const returnable = sl.qty - sl.qtyReturned;
      if (rl.qty > returnable) {
        throw new ApiError(400, 'QTY_EXCEEDED', `Cannot return ${rl.qty} × ${sl.productName}: only ${returnable} unit${returnable === 1 ? '' : 's'} available for return.`);
      }
      const lineRefund = Math.round((sl.lineTotal / sl.qty) * rl.qty);
      refundTotal += lineRefund;
      prepared.push({ sl, qty: rl.qty, restock: rl.restock, condition: rl.condition, lineRefund });
    }
    refundTotal = Math.round(refundTotal);
    if (refundTotal <= 0) throw new ApiError(400, 'REFUND_ZERO', 'The refund total must be greater than zero.');

    // ---- c. Approval rule (refunds over GH₵ 200 need sales.refund.approve) ----
    let approvedById: string | null = null;
    if (refundTotal > REFUND_APPROVAL_THRESHOLD) {
      const canApprove = ctx.user.isSuperAdmin || ctx.user.permissions.includes('sales.refund.approve');
      if (!canApprove) {
        throw new ApiError(403, 'APPROVAL_REQUIRED', `Refunds over GH₵ 200.00 require approval authority (sales.refund.approve). Ask a manager to process this return.`);
      }
      approvedById = userId;
    }

    // ---- d. Create the return + update sale lines / sale status ----
    const code = await nextCode(tx, orgId, 'return', 'RET');
    const restockQty = prepared.filter((p) => p.restock).reduce((s, p) => s + p.qty, 0);

    const saleReturn = await tx.saleReturn.create({
      data: {
        orgId,
        branchId: sale.branchId,
        saleId: sale.id,
        code,
        userId,
        approvedBy: approvedById,
        reason: input.reason,
        refundMethod: input.refundMethod,
        refundTotal,
        restockQty,
        status: 'COMPLETED',
        lines: {
          create: prepared.map((p) => ({
            saleLineId: p.sl.id,
            qty: p.qty,
            unitPrice: p.sl.unitPrice,
            restock: p.restock,
            condition: p.condition,
            lineTotal: p.lineRefund,
          })),
        },
      },
    });

    const returnedQtyByLine = new Map(prepared.map((p) => [p.sl.id, p.qty]));
    for (const p of prepared) {
      await tx.saleLine.update({ where: { id: p.sl.id }, data: { qtyReturned: { increment: p.qty } } });
    }
    const fullyReturned = sale.lines.every((sl) => sl.qtyReturned + (returnedQtyByLine.get(sl.id) ?? 0) >= sl.qty);
    await tx.sale.update({
      where: { id: sale.id },
      data: { status: fullyReturned ? 'RETURNED' : 'PARTIALLY_RETURNED' },
    });

    // ---- e. Stock: restock into the branch sales floor (original batch if known) ----
    if (restockQty > 0) {
      const location =
        (await tx.stockLocation.findFirst({ where: { branchId: sale.branchId, isActive: true, type: 'SALES_FLOOR' } })) ??
        (await tx.stockLocation.findFirst({ where: { branchId: sale.branchId, isActive: true } }));
      if (!location) throw new ApiError(400, 'NO_STOCK_LOCATION', 'This branch has no active stock location to restock into.');

      const productIds = [...new Set(prepared.filter((p) => p.restock).map((p) => p.sl.productId))];
      const products = await tx.product.findMany({ where: { id: { in: productIds } }, select: { id: true, trackBatches: true, trackStock: true } });
      const productById = new Map(products.map((p) => [p.id, p]));

      for (const p of prepared) {
        if (!p.restock) continue;
        const product = productById.get(p.sl.productId);
        if (!product?.trackStock) continue; // symmetric with checkout: non-tracked items skip stock
        const movementType = p.condition === 'GOOD' ? 'RETURN_IN' : 'DAMAGE';
        let batchId: string | null = null;

        // Return into the ORIGINAL batch when the sale line was batch-deducted
        if (p.sl.batchId) {
          const batch = await tx.stockBatch.findUnique({ where: { id: p.sl.batchId } });
          if (batch && batch.locationId === location.id && batch.status !== 'WRITE_OFF') {
            batchId = batch.id;
          }
        }
        // Otherwise batch-tracked, sellable goods go to a segregated RETURNS batch
        if (!batchId && movementType === 'RETURN_IN' && product.trackBatches) {
          const batchNumber = `RET-${code}`;
          batchId = (
            await tx.stockBatch.upsert({
              where: { productId_locationId_batchNumber: { productId: p.sl.productId, locationId: location.id, batchNumber } },
              create: { productId: p.sl.productId, locationId: location.id, batchNumber, qtyRemaining: 0, status: 'ACTIVE' },
              update: {},
            })
          ).id;
        }

        await applyStockMovement(tx, {
          orgId,
          productId: p.sl.productId,
          variantId: p.sl.variantId,
          locationId: location.id,
          batchId,
          type: movementType,
          quantity: p.qty,
          refType: 'SaleReturn',
          refId: saleReturn.id,
          reason: `Return ${code} — ${p.condition.toLowerCase()}`,
          userId,
        });
      }
    }

    // ---- f. Register session cash decrement (may go negative — real scenario) ----
    let cashRefunded = 0;
    if ((input.refundMethod === 'CASH' || input.refundMethod === 'ORIGINAL_METHOD') && sale.registerSessionId) {
      cashRefunded = refundTotal;
      if (input.refundMethod === 'ORIGINAL_METHOD') {
        const cashPaid = sale.payments.filter((p) => p.method === 'CASH').reduce((s, p) => s + p.amount, 0);
        const paidTotal = sale.payments.reduce((s, p) => s + p.amount, 0);
        cashRefunded = paidTotal > 0 ? Math.min(refundTotal, Math.round((refundTotal * cashPaid) / paidTotal)) : 0;
      }
      if (cashRefunded > 0) {
        await tx.registerSession.update({
          where: { id: sale.registerSessionId },
          data: { cashTotal: { decrement: cashRefunded } },
        });
      }
    }

    // ---- g. Loyalty reversal (proportional; redeemed points stay redeemed) ----
    let loyaltyReversed = 0;
    let earnedPoints = sale.loyaltyPointsEarned;
    if (earnedPoints <= 0 && sale.customerId) {
      // The POS loyalty ledger is the authoritative record of points earned on
      // this sale (sale.loyaltyPointsEarned may not be set by older receipts).
      const earnTx = await tx.loyaltyTransaction.findFirst({ where: { saleId: sale.id, type: 'EARN' } });
      earnedPoints = earnTx ? Math.abs(earnTx.points) : 0;
    }
    if (sale.customer?.loyaltyAccount && earnedPoints > 0 && sale.total > 0) {
      const target = Math.round((earnedPoints * refundTotal) / sale.total);
      loyaltyReversed = Math.min(sale.customer.loyaltyAccount.pointsBalance, target);
      if (loyaltyReversed > 0) {
        await tx.loyaltyAccount.update({
          where: { id: sale.customer.loyaltyAccount.id },
          data: { pointsBalance: { decrement: loyaltyReversed } },
        });
        await tx.loyaltyTransaction.create({
          data: {
            accountId: sale.customer.loyaltyAccount.id,
            type: 'REVERSE',
            points: -loyaltyReversed,
            saleId: sale.id,
            note: `Reversed on return ${code}`,
            createdBy: userId,
          },
        });
      }
    }

    // ---- h. Accounting: balanced double-entry return journal ----
    const restockCost = prepared
      .filter((p) => p.restock && p.condition === 'GOOD')
      .reduce((s, p) => s + p.sl.costPrice * p.qty, 0);
    const damagedCost = prepared
      .filter((p) => p.restock && p.condition !== 'GOOD')
      .reduce((s, p) => s + p.sl.costPrice * p.qty, 0);
    const taxPortion = sale.total > 0 ? Math.round((sale.taxTotal * refundTotal) / sale.total) : 0;
    await postReturnJournal(tx, {
      orgId,
      returnId: saleReturn.id,
      returnCode: code,
      userId,
      refundMethod: input.refundMethod,
      refundTotal,
      taxPortion,
      restockCost,
      damagedCost,
    });

    // ---- i. Credit note for account refunds ----
    if (input.refundMethod === 'CREDIT_NOTE' && sale.customerId) {
      await tx.creditNote.create({
        data: {
          orgId,
          customerId: sale.customerId,
          amount: refundTotal,
          reason: `Return ${code}: ${input.reason}`,
          createdBy: userId,
        },
      });
    }

    // ---- Response: the full return with lines ----
    const full = await tx.saleReturn.findUnique({
      where: { id: saleReturn.id },
      include: {
        user: { select: { id: true, name: true } },
        approver: { select: { id: true, name: true } },
        sale: { select: { id: true, code: true, createdAt: true, customerId: true } },
        lines: { include: { saleLine: { select: { productName: true, sku: true, qty: true, qtyReturned: true } } } },
      },
    });

    return {
      id: full!.id,
      code: full!.code,
      createdAt: full!.createdAt,
      branchId: full!.branchId,
      saleId: full!.sale.id,
      saleCode: full!.sale.code,
      reason: full!.reason,
      refundMethod: full!.refundMethod,
      refundTotal: full!.refundTotal,
      restockQty: full!.restockQty,
      status: full!.status,
      userName: full!.user?.name ?? null,
      approverName: full!.approver?.name ?? null,
      lines: full!.lines.map((l) => ({
        id: l.id,
        productName: l.saleLine.productName,
        sku: l.saleLine.sku,
        qty: l.qty,
        unitPrice: l.unitPrice,
        lineTotal: l.lineTotal,
        restock: l.restock,
        condition: l.condition,
      })),
      saleStatusAfter: fullyReturned ? 'RETURNED' : 'PARTIALLY_RETURNED',
      cashRefunded,
      loyaltyPointsReversed: loyaltyReversed,
      restockCost,
      damagedCost,
      taxPortion,
    };
  });

  await audit({
    orgId,
    branchId: result.branchId,
    userId,
    action: 'sale.returned',
    entityType: 'SaleReturn',
    entityId: result.id,
    meta: { code: result.code, saleCode: result.saleCode, refundTotal: result.refundTotal, refundMethod: result.refundMethod, lines: result.lines.length },
  });

  return result;
});
