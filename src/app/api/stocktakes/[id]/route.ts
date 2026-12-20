// Repent Enterprise — stocktake detail + lifecycle actions:
// start / save_counts / submit_review / approve / cancel (+ add_lines for
// empty sheets). Approval applies every non-zero variance to stock through
// applyStockMovement (type STOCKTAKE) in one atomic transaction.
// Blind counts hide expected quantities until the sheet reaches REVIEW.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { applyStockMovement } from '@/lib/inventory';

type Tx = Prisma.TransactionClient;

function mapDetail(
  s: Prisma.StocktakeGetPayload<{
    include: {
      location: { select: { id: true; code: true; name: true } };
      creator: { select: { id: true; name: true } };
      approver: { select: { id: true; name: true } };
      lines: { include: { product: { select: { id: true; name: true; sku: true } } } };
    };
  }>
) {
  // Blind counts: expected qty stays hidden until the sheet is submitted for review.
  const hideExpected = s.isBlind && (s.status === 'DRAFT' || s.status === 'IN_PROGRESS');
  return {
    id: s.id,
    code: s.code,
    type: s.type,
    isBlind: s.isBlind,
    status: s.status,
    note: s.note,
    createdAt: s.createdAt,
    approvedAt: s.approvedAt,
    location: s.location,
    createdById: s.creator?.id ?? null,
    createdByName: s.creator?.name ?? null,
    approvedById: s.approver?.id ?? null,
    approvedByName: s.approver?.name ?? null,
    hideExpected,
    lines: s.lines.map((l) => ({
      id: l.id,
      productId: l.productId,
      productName: l.product.name,
      sku: l.product.sku,
      expectedQty: hideExpected ? null : l.expectedQty,
      countedQty: l.countedQty,
      variance: hideExpected ? null : l.variance,
      note: l.note,
    })),
    totals: {
      lines: s.lines.length,
      counted: s.lines.filter((l) => l.countedQty !== null).length,
      varianceLines: s.lines.filter((l) => (l.variance ?? 0) !== 0).length,
      totalVariance: s.lines.reduce((sum, l) => sum + (l.variance ?? 0), 0),
    },
  };
}

async function loadDetail(tx: Tx, orgId: string, id: string) {
  const s = await tx.stocktake.findFirst({
    where: { id, orgId },
    include: {
      location: { select: { id: true, code: true, name: true } },
      creator: { select: { id: true, name: true } },
      approver: { select: { id: true, name: true } },
      lines: { include: { product: { select: { id: true, name: true, sku: true } } } },
    },
  });
  return s ? mapDetail(s) : null;
}

export const GET = route({ permission: 'inventory.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const detail = await loadDetail(db, orgId, ctx.params.id);
  if (!detail) throw new ApiError(404, 'NOT_FOUND', 'Stocktake not found.');
  return detail;
});

// ---------- action schemas ----------

const patchSchema = z.object({
  action: z.enum(['start', 'save_counts', 'submit_review', 'approve', 'cancel', 'add_lines']),
  reason: z.string().trim().max(500).nullish(),
  note: z.string().trim().max(500).nullish(),
  zeroMissing: z.boolean().optional(),
  counts: z.array(z.object({
    lineId: z.string().min(1),
    countedQty: z.number().int().min(0, 'Counted quantity cannot be negative').max(1_000_000),
    note: z.string().trim().max(300).nullish(),
  })).max(500).nullish(),
  productIds: z.array(z.string().min(1)).max(500).nullish(),
});

export const PATCH = route({ permission: 'inventory.view' }, async (ctx) => {
  const input = validate(patchSchema, ctx.body);
  const orgId = ctx.user.orgId!;
  const userId = ctx.user.id;
  const id = ctx.params.id;

  const isSuperAdmin = ctx.user.isSuperAdmin;
  const hasPerm = (perm: string) => isSuperAdmin || ctx.user.permissions.includes(perm);

  const result = await db.$transaction(async (tx) => {
    const stocktake = await tx.stocktake.findFirst({
      where: { id, orgId },
      include: {
        location: { select: { id: true, name: true } },
        lines: { include: { product: { select: { id: true, name: true, sku: true, costPrice: true } } } },
      },
    });
    if (!stocktake) throw new ApiError(404, 'NOT_FOUND', 'Stocktake not found.');

    const isCreator = stocktake.createdBy === userId;

    switch (input.action) {
      // ------------------------------------------------------------------
      case 'start': {
        if (stocktake.status !== 'DRAFT') {
          throw new ApiError(400, 'INVALID_STATUS', `Only DRAFT stocktakes can be started (current: ${stocktake.status}).`);
        }
        if (!isCreator && !hasPerm('inventory.count')) {
          throw new ApiError(403, 'FORBIDDEN', 'Only the creator or a user with inventory.count may start this stocktake.');
        }
        await tx.stocktake.update({ where: { id }, data: { status: 'IN_PROGRESS' } });
        return {
          action: 'start', code: stocktake.code, status: 'IN_PROGRESS', reason: input.reason ?? null,
          location: stocktake.location.name,
          meta: { lines: stocktake.lines.length, isBlind: stocktake.isBlind },
        };
      }

      // ------------------------------------------------------------------
      case 'add_lines': {
        if (stocktake.status !== 'DRAFT') {
          throw new ApiError(400, 'INVALID_STATUS', 'Products can only be added to a DRAFT stocktake.');
        }
        if (!isCreator && !hasPerm('inventory.count')) {
          throw new ApiError(403, 'FORBIDDEN', 'Only the creator or a user with inventory.count may edit this stocktake.');
        }
        if (!input.productIds || input.productIds.length === 0) {
          throw new ApiError(400, 'PRODUCTS_REQUIRED', 'Select at least one product to add.');
        }
        const existing = new Set(stocktake.lines.map((l) => l.productId));
        const uniqueIds = [...new Set(input.productIds)].filter((pid) => !existing.has(pid));
        if (uniqueIds.length === 0) {
          throw new ApiError(400, 'ALREADY_ON_SHEET', 'All selected products are already on the count sheet.');
        }
        const products = await tx.product.findMany({ where: { id: { in: uniqueIds }, orgId } });
        if (products.length !== uniqueIds.length) {
          throw new ApiError(400, 'PRODUCT_INVALID', 'One or more products were not found.');
        }
        const balances = await tx.inventoryBalance.findMany({
          where: { productId: { in: uniqueIds }, locationId: stocktake.locationId },
          select: { productId: true, quantity: true },
        });
        const expected = new Map<string, number>();
        for (const b of balances) expected.set(b.productId, (expected.get(b.productId) ?? 0) + b.quantity);
        for (const pid of uniqueIds) {
          await tx.stocktakeLine.create({
            data: { stocktakeId: stocktake.id, productId: pid, expectedQty: expected.get(pid) ?? 0 },
          });
        }
        return {
          action: 'add_lines', code: stocktake.code, status: stocktake.status, reason: input.reason ?? null,
          location: stocktake.location.name,
          meta: { added: uniqueIds.length, lineCount: stocktake.lines.length + uniqueIds.length },
        };
      }

      // ------------------------------------------------------------------
      case 'save_counts': {
        if (stocktake.status !== 'IN_PROGRESS') {
          throw new ApiError(400, 'INVALID_STATUS', `Counts can only be saved while the stocktake is IN_PROGRESS (current: ${stocktake.status}).`);
        }
        if (!hasPerm('inventory.count')) {
          throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to record stock counts.');
        }
        if (!input.counts || input.counts.length === 0) {
          throw new ApiError(400, 'COUNTS_REQUIRED', 'Provide at least one counted line.');
        }
        const lineMap = new Map(stocktake.lines.map((l) => [l.id, l]));
        const seen = new Set<string>();
        const saved: { product: string; counted: number; variance: number }[] = [];
        for (const c of input.counts) {
          if (seen.has(c.lineId)) {
            throw new ApiError(400, 'DUPLICATE_LINES', 'The same count line appears more than once.');
          }
          seen.add(c.lineId);
          const line = lineMap.get(c.lineId);
          if (!line) throw new ApiError(400, 'LINE_INVALID', 'A count line does not belong to this stocktake.');
          const variance = c.countedQty - line.expectedQty; // expected is kept server-side even when hidden
          await tx.stocktakeLine.update({
            where: { id: line.id },
            data: { countedQty: c.countedQty, variance, note: c.note ?? line.note },
          });
          saved.push({ product: line.product.name, counted: c.countedQty, variance });
        }
        return {
          action: 'save_counts', code: stocktake.code, status: stocktake.status, reason: input.reason ?? null,
          location: stocktake.location.name,
          meta: { saved },
        };
      }

      // ------------------------------------------------------------------
      case 'submit_review': {
        if (stocktake.status !== 'IN_PROGRESS') {
          throw new ApiError(400, 'INVALID_STATUS', `Only IN_PROGRESS stocktakes can be submitted for review (current: ${stocktake.status}).`);
        }
        if (!isCreator && !hasPerm('inventory.count')) {
          throw new ApiError(403, 'FORBIDDEN', 'Only the creator or a user with inventory.count may submit this stocktake.');
        }

        // Optionally treat missing counts as zero before submitting.
        if (input.zeroMissing) {
          for (const line of stocktake.lines) {
            if (line.countedQty === null) {
              await tx.stocktakeLine.update({
                where: { id: line.id },
                data: { countedQty: 0, variance: -line.expectedQty },
              });
            }
          }
        }

        const freshLines = await tx.stocktakeLine.findMany({ where: { stocktakeId: stocktake.id } });
        const missing = freshLines.filter((l) => l.countedQty === null);
        if (missing.length > 0) {
          throw new ApiError(
            400,
            'COUNTS_INCOMPLETE',
            `${missing.length} of ${freshLines.length} lines have not been counted. Count them (or choose "set missing to zero") before submitting.`,
          );
        }
        await tx.stocktake.update({ where: { id }, data: { status: 'REVIEW' } });
        return {
          action: 'submit_review', code: stocktake.code, status: 'REVIEW', reason: input.reason ?? null,
          location: stocktake.location.name,
          meta: { lines: freshLines.length, zeroMissing: !!input.zeroMissing },
        };
      }

      // ------------------------------------------------------------------
      case 'approve': {
        if (stocktake.status !== 'REVIEW') {
          throw new ApiError(400, 'INVALID_STATUS', `Only stocktakes in REVIEW can be approved (current: ${stocktake.status}).`);
        }
        if (!hasPerm('inventory.count.approve')) {
          throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to approve stocktake variances.');
        }
        if (isCreator && !isSuperAdmin) {
          throw new ApiError(403, 'APPROVAL_SEPARATION', 'You cannot approve your own stocktake. Approval must be done by a different approver.');
        }

        const adjusted: { product: string; variance: number; balanceAfter: number }[] = [];
        let totalVarianceValue = 0;
        for (const line of stocktake.lines) {
          const counted = line.countedQty;
          if (counted === null) {
            throw new ApiError(400, 'COUNTS_INCOMPLETE', `Count for ${line.product.name} is missing — cannot approve an incomplete sheet.`);
          }
          const variance = counted - line.expectedQty;
          if (variance === 0) continue;
          totalVarianceValue += variance * line.product.costPrice;
          const balanceAfter = await applyStockMovement(tx, {
            orgId,
            productId: line.productId,
            locationId: stocktake.locationId,
            batchId: null,
            type: 'STOCKTAKE',
            quantity: variance, // signed: negative brings the balance down
            refType: 'Stocktake',
            refId: stocktake.id,
            reason: `Stocktake ${stocktake.code} variance`,
            userId,
          });
          adjusted.push({ product: line.product.name, variance, balanceAfter });
        }

        await tx.stocktake.update({
          where: { id },
          data: { status: 'APPROVED', approvedBy: userId, approvedAt: new Date() },
        });
        return {
          action: 'approve', code: stocktake.code, status: 'APPROVED', reason: input.reason ?? null,
          location: stocktake.location.name,
          meta: { adjusted, totalVarianceValue, lines: stocktake.lines.length },
        };
      }

      // ------------------------------------------------------------------
      case 'cancel': {
        if (!['DRAFT', 'IN_PROGRESS'].includes(stocktake.status)) {
          throw new ApiError(400, 'INVALID_STATUS', `A ${stocktake.status} stocktake cannot be cancelled.`);
        }
        if (!isCreator && !hasPerm('inventory.count') && !hasPerm('inventory.count.approve')) {
          throw new ApiError(403, 'FORBIDDEN', 'Only the creator, a counter or an approver may cancel this stocktake.');
        }
        if (!input.reason || input.reason.trim().length < 3) {
          throw new ApiError(400, 'REASON_REQUIRED', 'A reason is required to cancel a stocktake.');
        }
        await tx.stocktake.update({ where: { id }, data: { status: 'CANCELLED' } });
        return {
          action: 'cancel', code: stocktake.code, status: 'CANCELLED', reason: input.reason,
          location: stocktake.location.name,
          meta: { lines: stocktake.lines.length },
        };
      }
    }
  }, { timeout: 30000 });

  const AUDIT_ACTIONS: Record<string, string> = {
    start: 'stocktake.started',
    add_lines: 'stocktake.lines_added',
    save_counts: 'stocktake.counts_saved',
    submit_review: 'stocktake.submitted',
    approve: 'stocktake.approved',
    cancel: 'stocktake.cancelled',
  };
  await audit({
    orgId, userId,
    action: AUDIT_ACTIONS[result.action],
    entityType: 'Stocktake', entityId: id,
    reason: result.reason ?? undefined,
    meta: { code: result.code, status: result.status, location: result.location, ...result.meta },
  });

  const detail = await loadDetail(db, orgId, id);
  return { result, stocktake: detail };
});
