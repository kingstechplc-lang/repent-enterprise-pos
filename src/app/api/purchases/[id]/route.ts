// Repent Enterprise — purchase order detail + lifecycle actions
// (submit / approve / reject / cancel / update) with approval separation.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import type { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

async function loadPoDetail(tx: Tx, orgId: string, id: string) {
  const po = await tx.purchaseOrder.findFirst({
    where: { id, orgId },
    include: {
      supplier: { select: { id: true, name: true, phone: true, contactPerson: true } },
      destinationLocation: { select: { id: true, name: true, code: true } },
      creator: { select: { id: true, name: true } },
      approver: { select: { id: true, name: true } },
      lines: {
        include: { product: { select: { id: true, name: true, sku: true, trackBatches: true, unit: true } } },
      },
      goodsReceipts: {
        orderBy: { receivedAt: 'desc' },
        select: {
          id: true, code: true, receivedAt: true, total: true, notes: true,
          location: { select: { name: true } },
          receiver: { select: { name: true } },
          _count: { select: { lines: true } },
        },
      },
    },
  });
  if (!po) return null;
  return {
    id: po.id,
    code: po.code,
    status: po.status,
    total: po.total,
    expectedDate: po.expectedDate,
    notes: po.notes,
    createdAt: po.createdAt,
    updatedAt: po.updatedAt,
    supplier: po.supplier,
    destinationLocation: po.destinationLocation,
    createdById: po.creator?.id ?? null,
    createdByName: po.creator?.name ?? null,
    approvedById: po.approver?.id ?? null,
    approvedByName: po.approver?.name ?? null,
    lines: po.lines.map((l) => ({
      id: l.id,
      productId: l.productId,
      productName: l.product.name,
      sku: l.product.sku,
      unit: l.product.unit,
      trackBatches: l.product.trackBatches,
      qtyOrdered: l.qtyOrdered,
      qtyReceived: l.qtyReceived,
      unitCost: l.unitCost,
      lineTotal: l.qtyOrdered * l.unitCost,
      note: l.note,
    })),
    goodsReceipts: po.goodsReceipts.map((gr) => ({
      id: gr.id,
      code: gr.code,
      receivedAt: gr.receivedAt,
      total: gr.total,
      notes: gr.notes,
      locationName: gr.location.name,
      receivedByName: gr.receiver?.name ?? null,
      lineCount: gr._count.lines,
    })),
  };
}

export const GET = route({ permission: 'purchases.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const detail = await loadPoDetail(db, orgId, ctx.params.id);
  if (!detail) throw new ApiError(404, 'NOT_FOUND', 'Purchase order not found.');
  return detail;
});

// ---------- action schemas ----------

const lineSchema = z.object({
  productId: z.string().min(1),
  qtyOrdered: z.number().int().positive('Quantity must be greater than zero').max(1_000_000),
  unitCost: z.number().int().min(0, 'Unit cost cannot be negative'),
  note: z.string().trim().max(300).nullish(),
});

const patchSchema = z.object({
  action: z.enum(['submit', 'approve', 'reject', 'cancel', 'update']),
  reason: z.string().trim().max(500).nullish(),
  notes: z.string().trim().max(1000).nullish(),
  expectedDate: z.string().min(4).nullish(),
  destinationLocationId: z.string().min(1).nullish(),
  lines: z.array(lineSchema).min(1).nullish(),
});

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value.length === 10 ? `${value}T00:00:00.000Z` : value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export const PATCH = route({ permission: 'purchases.view' }, async (ctx) => {
  const input = validate(patchSchema, ctx.body);
  const orgId = ctx.user.orgId!;
  const userId = ctx.user.id;
  const id = ctx.params.id;

  const isSuperAdmin = ctx.user.isSuperAdmin;
  const hasPerm = (perm: string) => isSuperAdmin || ctx.user.permissions.includes(perm);

  const result = await db.$transaction(async (tx) => {
    const po = await tx.purchaseOrder.findFirst({
      where: { id, orgId },
      include: { supplier: { select: { name: true } }, _count: { select: { goodsReceipts: true } } },
    });
    if (!po) throw new ApiError(404, 'NOT_FOUND', 'Purchase order not found.');

    const isCreator = po.createdBy === userId;
    const receiptCount = po._count.goodsReceipts;

    switch (input.action) {
      case 'submit': {
        if (po.status !== 'DRAFT') {
          throw new ApiError(400, 'INVALID_STATUS', `Only DRAFT purchase orders can be submitted (current: ${po.status}).`);
        }
        if (!isCreator && !hasPerm('purchases.create')) {
          throw new ApiError(403, 'FORBIDDEN', 'Only the creator or a user with purchases.create may submit this purchase order.');
        }
        await tx.purchaseOrder.update({ where: { id }, data: { status: 'SUBMITTED' } });
        return { action: 'submit', code: po.code, status: 'SUBMITTED', reason: input.reason ?? null, supplier: po.supplier.name };
      }

      case 'approve': {
        if (po.status !== 'SUBMITTED') {
          throw new ApiError(400, 'INVALID_STATUS', `Only SUBMITTED purchase orders can be approved (current: ${po.status}).`);
        }
        if (!hasPerm('purchases.approve')) {
          throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to approve purchase orders.');
        }
        if (isCreator && !isSuperAdmin) {
          throw new ApiError(403, 'APPROVAL_SEPARATION', 'You cannot approve your own purchase order. Approval must be done by a different approver.');
        }
        await tx.purchaseOrder.update({ where: { id }, data: { status: 'APPROVED', approvedBy: userId } });
        return { action: 'approve', code: po.code, status: 'APPROVED', reason: input.reason ?? null, supplier: po.supplier.name };
      }

      case 'reject': {
        if (po.status !== 'SUBMITTED') {
          throw new ApiError(400, 'INVALID_STATUS', `Only SUBMITTED purchase orders can be rejected (current: ${po.status}).`);
        }
        if (!hasPerm('purchases.approve')) {
          throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to reject purchase orders.');
        }
        if (!input.reason || input.reason.trim().length < 3) {
          throw new ApiError(400, 'REASON_REQUIRED', 'A reason is required to reject a purchase order.');
        }
        await tx.purchaseOrder.update({ where: { id }, data: { status: 'REJECTED' } });
        return { action: 'reject', code: po.code, status: 'REJECTED', reason: input.reason, supplier: po.supplier.name };
      }

      case 'cancel': {
        if (!['DRAFT', 'SUBMITTED', 'APPROVED'].includes(po.status)) {
          throw new ApiError(400, 'INVALID_STATUS', `A ${po.status} purchase order cannot be cancelled.`);
        }
        if (!hasPerm('purchases.create')) {
          throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to cancel purchase orders.');
        }
        const freshCount = await tx.goodsReceipt.count({ where: { purchaseOrderId: id } });
        if (freshCount > 0) {
          throw new ApiError(400, 'RECEIPTS_EXIST', 'This purchase order already has goods receipts and cannot be cancelled.');
        }
        await tx.purchaseOrder.update({ where: { id }, data: { status: 'CANCELLED' } });
        return { action: 'cancel', code: po.code, status: 'CANCELLED', reason: input.reason ?? null, supplier: po.supplier.name };
      }

      case 'update': {
        if (po.status !== 'DRAFT') {
          throw new ApiError(400, 'INVALID_STATUS', 'Only DRAFT purchase orders can be edited.');
        }
        if (!isCreator && !hasPerm('purchases.create')) {
          throw new ApiError(403, 'FORBIDDEN', 'Only the creator or a user with purchases.create may edit this purchase order.');
        }
        const freshCount = await tx.goodsReceipt.count({ where: { purchaseOrderId: id } });
        if (freshCount > 0) {
          throw new ApiError(400, 'RECEIPTS_EXIST', 'Goods receipts already exist against this purchase order.');
        }

        const data: Record<string, unknown> = {};
        if (input.notes !== undefined) data.notes = input.notes ?? null;
        if (input.destinationLocationId !== undefined) {
          if (input.destinationLocationId) {
            const location = await tx.stockLocation.findFirst({ where: { id: input.destinationLocationId, orgId } });
            if (!location || !location.isActive) throw new ApiError(400, 'LOCATION_INVALID', 'Destination location not found or inactive.');
            data.destinationLocationId = location.id;
          } else {
            data.destinationLocationId = null;
          }
        }
        if (input.expectedDate !== undefined) {
          if (input.expectedDate === null || input.expectedDate === '') {
            data.expectedDate = null;
          } else {
            const d = parseDate(input.expectedDate);
            if (!d) throw new ApiError(400, 'VALIDATION_ERROR', 'Expected date is invalid.');
            data.expectedDate = d;
          }
        }

        let total = po.total;
        if (input.lines) {
          const productIds = [...new Set(input.lines.map((l) => l.productId))];
          const products = await tx.product.findMany({ where: { id: { in: productIds }, orgId } });
          const productMap = new Map(products.map((p) => [p.id, p]));
          for (const line of input.lines) {
            const p = productMap.get(line.productId);
            if (!p || !p.isActive) throw new ApiError(400, 'PRODUCT_INVALID', `Product ${line.productId} is unavailable or inactive.`);
          }
          total = input.lines.reduce((sum, l) => sum + l.qtyOrdered * l.unitCost, 0);
          await tx.purchaseOrderLine.deleteMany({ where: { purchaseOrderId: id } });
          await tx.purchaseOrder.update({
            where: { id },
            data: {
              ...data,
              total,
              lines: {
                create: input.lines.map((l) => ({
                  productId: l.productId,
                  qtyOrdered: l.qtyOrdered,
                  unitCost: l.unitCost,
                  note: l.note ?? null,
                })),
              },
            },
          });
        } else {
          await tx.purchaseOrder.update({ where: { id }, data: { ...data, total } });
        }

        return {
          action: 'update', code: po.code, status: po.status, reason: input.reason ?? null,
          supplier: po.supplier.name, total, linesReplaced: input.lines ? input.lines.length : 0,
        };
      }
    }
  }, { timeout: 30000 });

  const AUDIT_ACTIONS: Record<string, string> = {
    submit: 'purchase.submitted',
    approve: 'purchase.approved',
    reject: 'purchase.rejected',
    cancel: 'purchase.cancelled',
    update: 'purchase.updated',
  };
  await audit({
    orgId, userId,
    action: AUDIT_ACTIONS[result.action],
    entityType: 'PurchaseOrder', entityId: id,
    reason: result.reason ?? undefined,
    meta: { code: result.code, status: result.status, supplier: result.supplier },
  });

  const detail = await loadPoDetail(db, orgId, id);
  return { result, purchaseOrder: detail };
});
