// Repent Enterprise — stock transfer detail + lifecycle actions:
// submit / approve / reject / dispatch / receive / complete_exception / cancel.
// All stock changes go through applyStockMovement inside one transaction;
// dispatch allocates batch-tracked stock FEFO, receive re-creates the same
// batch numbers at the destination. Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { applyStockMovement, allocateBatchesFEFO } from '@/lib/inventory';

type Tx = Prisma.TransactionClient;

async function loadTransferDetail(tx: Tx, orgId: string, id: string) {
  const t = await tx.stockTransfer.findFirst({
    where: { id, orgId },
    include: {
      fromLocation: {
        select: { id: true, code: true, name: true, branch: { select: { name: true } }, warehouse: { select: { name: true } } },
      },
      toLocation: {
        select: { id: true, code: true, name: true, branch: { select: { name: true } }, warehouse: { select: { name: true } } },
      },
      creator: { select: { id: true, name: true } },
      approver: { select: { id: true, name: true } },
      dispatcher: { select: { id: true, name: true } },
      receiver: { select: { id: true, name: true } },
      lines: {
        include: {
          product: { select: { id: true, name: true, sku: true, trackBatches: true } },
          batch: { select: { id: true, batchNumber: true, expiryDate: true } },
        },
      },
    },
  });
  if (!t) return null;
  return {
    id: t.id,
    code: t.code,
    status: t.status,
    notes: t.notes,
    expectedDate: t.expectedDate,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    fromLocation: t.fromLocation,
    toLocation: t.toLocation,
    createdById: t.creator?.id ?? null,
    createdByName: t.creator?.name ?? null,
    approvedById: t.approver?.id ?? null,
    approvedByName: t.approver?.name ?? null,
    dispatchedById: t.dispatcher?.id ?? null,
    dispatchedByName: t.dispatcher?.name ?? null,
    receivedById: t.receiver?.id ?? null,
    receivedByName: t.receiver?.name ?? null,
    lines: t.lines.map((l) => ({
      id: l.id,
      productId: l.productId,
      productName: l.product.name,
      sku: l.product.sku,
      trackBatches: l.product.trackBatches,
      batchId: l.batchId,
      batchNumber: l.batch?.batchNumber ?? null,
      batchExpiryDate: l.batch?.expiryDate ?? null,
      qtyRequested: l.qtyRequested,
      qtyApproved: l.qtyApproved,
      qtyDispatched: l.qtyDispatched,
      qtyReceived: l.qtyReceived,
    })),
    totals: {
      requested: t.lines.reduce((s, l) => s + l.qtyRequested, 0),
      approved: t.lines.reduce((s, l) => s + (l.qtyApproved ?? 0), 0),
      dispatched: t.lines.reduce((s, l) => s + (l.qtyDispatched ?? 0), 0),
      received: t.lines.reduce((s, l) => s + (l.qtyReceived ?? 0), 0),
    },
  };
}

export const GET = route({ permission: 'inventory.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const detail = await loadTransferDetail(db, orgId, ctx.params.id);
  if (!detail) throw new ApiError(404, 'NOT_FOUND', 'Stock transfer not found.');
  return detail;
});

// ---------- action schemas ----------

const patchSchema = z.object({
  action: z.enum(['submit', 'approve', 'reject', 'dispatch', 'receive', 'complete_exception', 'cancel']),
  reason: z.string().trim().max(500).nullish(),
  note: z.string().trim().max(500).nullish(),
  approvals: z.array(z.object({
    lineId: z.string().min(1),
    qtyApproved: z.number().int().min(0).max(1_000_000),
  })).max(200).nullish(),
  receipts: z.array(z.object({
    lineId: z.string().min(1),
    qtyReceived: z.number().int().min(0).max(1_000_000),
  })).max(200).nullish(),
});

/** Batch allocations actually dispatched for a line (from the immutable ledger). */
async function dispatchBatchAllocations(tx: Tx, transferId: string, fromLocationId: string, productId: string) {
  const movements = await tx.stockMovement.findMany({
    where: {
      refType: 'StockTransfer',
      refId: transferId,
      type: 'TRANSFER_OUT',
      productId,
      locationId: fromLocationId,
      batchId: { not: null },
      quantity: { lt: 0 },
    },
    include: { batch: true },
  });
  // Restore the dispatch (FEFO) order: earliest expiry first, then oldest receipt.
  return movements
    .filter((m) => m.batchId && m.batch)
    .map((m) => ({ batchId: m.batchId!, qty: -m.quantity, batch: m.batch! }))
    .sort((a, b) => {
      const ae = a.batch.expiryDate ? a.batch.expiryDate.getTime() : Number.MAX_SAFE_INTEGER;
      const be = b.batch.expiryDate ? b.batch.expiryDate.getTime() : Number.MAX_SAFE_INTEGER;
      return ae - be || a.batch.receivedAt.getTime() - b.batch.receivedAt.getTime();
    });
}

export const PATCH = route({ permission: 'inventory.view' }, async (ctx) => {
  const input = validate(patchSchema, ctx.body);
  const orgId = ctx.user.orgId!;
  const userId = ctx.user.id;
  const id = ctx.params.id;

  const isSuperAdmin = ctx.user.isSuperAdmin;
  const hasPerm = (perm: string) => isSuperAdmin || ctx.user.permissions.includes(perm);

  const result = await db.$transaction(async (tx) => {
    const transfer = await tx.stockTransfer.findFirst({
      where: { id, orgId },
      include: {
        fromLocation: { select: { id: true, name: true } },
        toLocation: { select: { id: true, name: true } },
        lines: { include: { product: true } },
      },
    });
    if (!transfer) throw new ApiError(404, 'NOT_FOUND', 'Stock transfer not found.');

    const isCreator = transfer.createdBy === userId;

    switch (input.action) {
      // ------------------------------------------------------------------
      case 'submit': {
        if (transfer.status !== 'DRAFT') {
          throw new ApiError(400, 'INVALID_STATUS', `Only DRAFT transfers can be submitted (current: ${transfer.status}).`);
        }
        if (!isCreator && !hasPerm('inventory.transfer.create')) {
          throw new ApiError(403, 'FORBIDDEN', 'Only the creator or a user with inventory.transfer.create may submit this transfer.');
        }
        await tx.stockTransfer.update({ where: { id }, data: { status: 'SUBMITTED' } });
        return {
          action: 'submit', code: transfer.code, status: 'SUBMITTED', reason: input.reason ?? null,
          from: transfer.fromLocation.name, to: transfer.toLocation.name,
          meta: { lines: transfer.lines.length, totalQty: transfer.lines.reduce((s, l) => s + l.qtyRequested, 0) },
        };
      }

      // ------------------------------------------------------------------
      case 'approve': {
        if (transfer.status !== 'SUBMITTED') {
          throw new ApiError(400, 'INVALID_STATUS', `Only SUBMITTED transfers can be approved (current: ${transfer.status}).`);
        }
        if (!hasPerm('inventory.transfer.approve')) {
          throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to approve stock transfers.');
        }
        if (isCreator && !isSuperAdmin) {
          throw new ApiError(403, 'APPROVAL_SEPARATION', 'You cannot approve your own transfer. Approval must be done by a different approver.');
        }

        // Per-line approved quantities: default to full request, adjustable down.
        const approvalMap = new Map<string, number>();
        if (input.approvals) {
          const lineIds = new Set(transfer.lines.map((l) => l.id));
          for (const a of input.approvals) {
            if (!lineIds.has(a.lineId)) {
              throw new ApiError(400, 'LINE_INVALID', 'An approval line does not belong to this transfer.');
            }
            approvalMap.set(a.lineId, a.qtyApproved);
          }
        }
        for (const line of transfer.lines) {
          const approved = approvalMap.has(line.id) ? approvalMap.get(line.id)! : line.qtyRequested;
          if (approved > line.qtyRequested) {
            throw new ApiError(
              400,
              'APPROVAL_EXCEEDS_REQUEST',
              `Approved quantity (${approved}) cannot exceed the requested quantity (${line.qtyRequested}) for ${line.product.name}.`,
            );
          }
          await tx.stockTransferLine.update({ where: { id: line.id }, data: { qtyApproved: approved } });
        }
        await tx.stockTransfer.update({ where: { id }, data: { status: 'APPROVED', approvedBy: userId } });
        return {
          action: 'approve', code: transfer.code, status: 'APPROVED', reason: input.reason ?? null,
          from: transfer.fromLocation.name, to: transfer.toLocation.name,
          meta: {
            lines: transfer.lines.map((l) => ({
              product: l.product.name,
              requested: l.qtyRequested,
              approved: approvalMap.has(l.id) ? approvalMap.get(l.id)! : l.qtyRequested,
            })),
          },
        };
      }

      // ------------------------------------------------------------------
      case 'reject': {
        if (transfer.status !== 'SUBMITTED') {
          throw new ApiError(400, 'INVALID_STATUS', `Only SUBMITTED transfers can be rejected (current: ${transfer.status}).`);
        }
        if (!hasPerm('inventory.transfer.approve')) {
          throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to reject stock transfers.');
        }
        if (!input.reason || input.reason.trim().length < 3) {
          throw new ApiError(400, 'REASON_REQUIRED', 'A reason is required to reject a transfer.');
        }
        await tx.stockTransfer.update({ where: { id }, data: { status: 'REJECTED' } });
        return {
          action: 'reject', code: transfer.code, status: 'REJECTED', reason: input.reason,
          from: transfer.fromLocation.name, to: transfer.toLocation.name,
          meta: { lines: transfer.lines.length },
        };
      }

      // ------------------------------------------------------------------
      case 'dispatch': {
        if (transfer.status !== 'APPROVED') {
          throw new ApiError(400, 'INVALID_STATUS', `Only APPROVED transfers can be dispatched (current: ${transfer.status}).`);
        }
        if (!hasPerm('inventory.transfer.dispatch')) {
          throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to dispatch stock transfers.');
        }

        const dispatchedLines: { product: string; qty: number; batchNumbers: string[] }[] = [];
        for (const line of transfer.lines) {
          const qty = line.qtyApproved ?? 0;
          if (qty <= 0) {
            await tx.stockTransferLine.update({ where: { id: line.id }, data: { qtyDispatched: 0 } });
            dispatchedLines.push({ product: line.product.name, qty: 0, batchNumbers: [] });
            continue;
          }

          // Validate the source still holds the stock (it may have changed since approval).
          const bal = await tx.inventoryBalance.aggregate({
            where: { productId: line.productId, locationId: transfer.fromLocationId },
            _sum: { quantity: true },
          });
          if ((bal._sum.quantity ?? 0) < qty) {
            throw new ApiError(
              400,
              'INSUFFICIENT_STOCK',
              `Cannot dispatch ${line.product.name}: ${bal._sum.quantity ?? 0} available at ${transfer.fromLocation.name}, ${qty} approved for dispatch.`,
            );
          }

          if (line.product.trackBatches) {
            // FEFO allocation — one movement per batch, batchId set on each.
            const allocations = await allocateBatchesFEFO(tx, line.productId, transfer.fromLocationId, qty);
            const batchNumbers: string[] = [];
            for (const alloc of allocations) {
              await applyStockMovement(tx, {
                orgId,
                productId: line.productId,
                locationId: transfer.fromLocationId,
                batchId: alloc.batchId,
                type: 'TRANSFER_OUT',
                quantity: -alloc.qty,
                refType: 'StockTransfer',
                refId: transfer.id,
                reason: `Transfer ${transfer.code} dispatch`,
                userId,
              });
              const b = await tx.stockBatch.findUnique({ where: { id: alloc.batchId }, select: { batchNumber: true } });
              if (b) batchNumbers.push(b.batchNumber);
            }
            // Untracked remainder (no batch) if FEFO needed more than batched stock.
            const batchedQty = allocations.reduce((s, a) => s + a.qty, 0);
            if (batchedQty < qty) {
              await applyStockMovement(tx, {
                orgId,
                productId: line.productId,
                locationId: transfer.fromLocationId,
                batchId: null,
                type: 'TRANSFER_OUT',
                quantity: -(qty - batchedQty),
                refType: 'StockTransfer',
                refId: transfer.id,
                reason: `Transfer ${transfer.code} dispatch (unbatched portion)`,
                userId,
              });
            }
            // Keep the primary (earliest-expiry) batch on the line record.
            if (allocations.length > 0) {
              await tx.stockTransferLine.update({
                where: { id: line.id },
                data: { qtyDispatched: qty, batchId: allocations[0].batchId },
              });
            } else {
              await tx.stockTransferLine.update({ where: { id: line.id }, data: { qtyDispatched: qty } });
            }
            dispatchedLines.push({ product: line.product.name, qty, batchNumbers });
          } else {
            await applyStockMovement(tx, {
              orgId,
              productId: line.productId,
              locationId: transfer.fromLocationId,
              batchId: null,
              type: 'TRANSFER_OUT',
              quantity: -qty,
              refType: 'StockTransfer',
              refId: transfer.id,
              reason: `Transfer ${transfer.code} dispatch`,
              userId,
            });
            await tx.stockTransferLine.update({ where: { id: line.id }, data: { qtyDispatched: qty } });
            dispatchedLines.push({ product: line.product.name, qty, batchNumbers: [] });
          }
        }

        await tx.stockTransfer.update({ where: { id }, data: { status: 'IN_TRANSIT', dispatchedBy: userId } });
        return {
          action: 'dispatch', code: transfer.code, status: 'IN_TRANSIT', reason: input.reason ?? null,
          from: transfer.fromLocation.name, to: transfer.toLocation.name,
          meta: { lines: dispatchedLines },
        };
      }

      // ------------------------------------------------------------------
      case 'receive': {
        if (transfer.status !== 'IN_TRANSIT') {
          throw new ApiError(400, 'INVALID_STATUS', `Only IN_TRANSIT transfers can be received (current: ${transfer.status}).`);
        }
        if (!hasPerm('inventory.transfer.receive')) {
          throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to receive stock transfers.');
        }

        const lineMap = new Map(transfer.lines.map((l) => [l.id, l]));
        // Default (or empty receipts array): receive the full remaining quantity of every line.
        const receiptMap = new Map<string, number>();
        if (input.receipts && input.receipts.length > 0) {
          for (const r of input.receipts) {
            const line = lineMap.get(r.lineId);
            if (!line) throw new ApiError(400, 'LINE_INVALID', 'A receipt line does not belong to this transfer.');
            receiptMap.set(r.lineId, r.qtyReceived);
          }
        } else {
          for (const line of transfer.lines) {
            const remaining = (line.qtyDispatched ?? 0) - (line.qtyReceived ?? 0);
            if (remaining > 0) receiptMap.set(line.id, remaining);
          }
        }

        const receivedLines: { product: string; qty: number; batches: string[] }[] = [];
        for (const [lineId, qty] of receiptMap) {
          const line = lineMap.get(lineId)!;
          const already = line.qtyReceived ?? 0;
          const remaining = (line.qtyDispatched ?? 0) - already;
          if (qty > remaining) {
            throw new ApiError(
              400,
              'RECEIPT_EXCEEDS_DISPATCHED',
              `Cannot receive ${qty} of ${line.product.name}: only ${remaining} remain undelivered (${line.qtyDispatched ?? 0} dispatched, ${already} already received).`,
            );
          }
          if (qty === 0) continue;

          if (line.product.trackBatches) {
            // Re-create the source batch numbers at the destination (FEFO order),
            // mirroring exactly how dispatch consumed them.
            const allocations = await dispatchBatchAllocations(tx, transfer.id, transfer.fromLocationId, line.productId);
            let toApply = qty;
            const batches: string[] = [];
            for (const alloc of allocations) {
              if (toApply <= 0) break;
              const receivedAlreadyForBatch = Math.max(0, already - allocations
                .slice(0, allocations.indexOf(alloc))
                .reduce((s, a) => s + a.qty, 0));
              const batchRemaining = Math.max(0, alloc.qty - receivedAlreadyForBatch);
              if (batchRemaining <= 0) continue;
              const chunk = Math.min(toApply, batchRemaining);
              const srcBatch = alloc.batch;

              // Find or create the destination batch with the same batch number.
              let destBatch = await tx.stockBatch.findUnique({
                where: {
                  productId_locationId_batchNumber: {
                    productId: line.productId,
                    locationId: transfer.toLocationId,
                    batchNumber: srcBatch.batchNumber,
                  },
                },
              });
              if (!destBatch) {
                destBatch = await tx.stockBatch.create({
                  data: {
                    productId: line.productId,
                    locationId: transfer.toLocationId,
                    batchNumber: srcBatch.batchNumber,
                    expiryDate: srcBatch.expiryDate,
                    mfgDate: srcBatch.mfgDate,
                    qtyRemaining: 0,
                    status: 'ACTIVE',
                    costPrice: srcBatch.costPrice,
                  },
                });
              }
              await applyStockMovement(tx, {
                orgId,
                productId: line.productId,
                locationId: transfer.toLocationId,
                batchId: destBatch.id,
                type: 'TRANSFER_IN',
                quantity: chunk,
                refType: 'StockTransfer',
                refId: transfer.id,
                reason: `Transfer ${transfer.code} received`,
                userId,
              });
              batches.push(`${srcBatch.batchNumber}×${chunk}`);
              toApply -= chunk;
            }
            if (toApply > 0) {
              // Untracked portion dispatched without a batch — receive it untracked.
              await applyStockMovement(tx, {
                orgId,
                productId: line.productId,
                locationId: transfer.toLocationId,
                batchId: null,
                type: 'TRANSFER_IN',
                quantity: toApply,
                refType: 'StockTransfer',
                refId: transfer.id,
                reason: `Transfer ${transfer.code} received (unbatched portion)`,
                userId,
              });
            }
            receivedLines.push({ product: line.product.name, qty, batches });
          } else {
            await applyStockMovement(tx, {
              orgId,
              productId: line.productId,
              locationId: transfer.toLocationId,
              batchId: null,
              type: 'TRANSFER_IN',
              quantity: qty,
              refType: 'StockTransfer',
              refId: transfer.id,
              reason: `Transfer ${transfer.code} received`,
              userId,
            });
            receivedLines.push({ product: line.product.name, qty, batches: [] });
          }
          await tx.stockTransferLine.update({ where: { id: lineId }, data: { qtyReceived: already + qty } });
        }

        // Fully received? → RECEIVED, otherwise remain IN_TRANSIT (partial).
        const freshLines = await tx.stockTransferLine.findMany({ where: { transferId: transfer.id } });
        const fullyReceived = freshLines.every((l) => (l.qtyReceived ?? 0) >= (l.qtyDispatched ?? 0));
        const newStatus = fullyReceived ? 'RECEIVED' : 'IN_TRANSIT';
        await tx.stockTransfer.update({ where: { id }, data: { status: newStatus, receivedBy: userId } });

        return {
          action: 'receive', code: transfer.code, status: newStatus, reason: input.reason ?? null,
          from: transfer.fromLocation.name, to: transfer.toLocation.name,
          meta: { lines: receivedLines, fullyReceived },
        };
      }

      // ------------------------------------------------------------------
      case 'complete_exception': {
        if (transfer.status !== 'IN_TRANSIT') {
          throw new ApiError(400, 'INVALID_STATUS', `Only IN_TRANSIT transfers can be completed with a discrepancy (current: ${transfer.status}).`);
        }
        if (!hasPerm('inventory.transfer.receive')) {
          throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to complete stock transfers.');
        }
        if (!input.note || input.note.trim().length < 3) {
          throw new ApiError(400, 'NOTE_REQUIRED', 'A note documenting the discrepancy (missing/damaged quantities) is required.');
        }

        // Record the discrepancy — no phantom stock is created for the missing units.
        const discrepancies = transfer.lines
          .map((l) => ({
            product: l.product.name,
            dispatched: l.qtyDispatched ?? 0,
            received: l.qtyReceived ?? 0,
            missing: (l.qtyDispatched ?? 0) - (l.qtyReceived ?? 0),
          }))
          .filter((d) => d.missing > 0);

        const discrepancyNote = `[Completed with discrepancy — ${input.note.trim()}] Missing: ${
          discrepancies.map((d) => `${d.product} ×${d.missing}`).join(', ') || 'none'
        }.`;
        const notes = transfer.notes ? `${transfer.notes}\n${discrepancyNote}` : discrepancyNote;

        await tx.stockTransfer.update({
          where: { id },
          data: { status: 'COMPLETED', notes, receivedBy: transfer.receivedBy ?? userId },
        });
        return {
          action: 'complete_exception', code: transfer.code, status: 'COMPLETED', reason: input.note.trim(),
          from: transfer.fromLocation.name, to: transfer.toLocation.name,
          meta: { discrepancies, totalMissing: discrepancies.reduce((s, d) => s + d.missing, 0) },
        };
      }

      // ------------------------------------------------------------------
      case 'cancel': {
        if (!['DRAFT', 'SUBMITTED', 'APPROVED'].includes(transfer.status)) {
          throw new ApiError(400, 'INVALID_STATUS', `A ${transfer.status} transfer cannot be cancelled.`);
        }
        if (!isCreator && !hasPerm('inventory.transfer.approve')) {
          throw new ApiError(403, 'FORBIDDEN', 'Only the creator or an approver may cancel this transfer.');
        }
        if (!input.reason || input.reason.trim().length < 3) {
          throw new ApiError(400, 'REASON_REQUIRED', 'A reason is required to cancel a transfer.');
        }
        await tx.stockTransfer.update({ where: { id }, data: { status: 'CANCELLED' } });
        return {
          action: 'cancel', code: transfer.code, status: 'CANCELLED', reason: input.reason,
          from: transfer.fromLocation.name, to: transfer.toLocation.name,
          meta: { lines: transfer.lines.length },
        };
      }
    }
  }, { timeout: 30000 });

  const AUDIT_ACTIONS: Record<string, string> = {
    submit: 'transfer.submitted',
    approve: 'transfer.approved',
    reject: 'transfer.rejected',
    dispatch: 'transfer.dispatched',
    receive: 'transfer.received',
    complete_exception: 'transfer.completed_exception',
    cancel: 'transfer.cancelled',
  };
  await audit({
    orgId, userId,
    action: AUDIT_ACTIONS[result.action],
    entityType: 'StockTransfer', entityId: id,
    reason: result.reason ?? undefined,
    meta: { code: result.code, status: result.status, from: result.from, to: result.to, ...result.meta },
  });

  const detail = await loadTransferDetail(db, orgId, id);
  return { result, transfer: detail };
});
