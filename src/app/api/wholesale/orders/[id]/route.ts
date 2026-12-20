// Repent Enterprise — wholesale order detail + lifecycle actions.
// Lifecycle: DRAFT → QUOTED → SUBMITTED → APPROVED → PICKING → PACKED → DISPATCHED
// → DELIVERED → INVOICED → COMPLETED (+ REJECTED / CANCELLED).
// Stock is deducted ONLY at dispatch (SALE movements, refType 'WholesaleOrder').
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { nextCode } from '@/lib/numbering';
import { applyStockMovement, allocateBatchesFEFO } from '@/lib/inventory';
import { postInvoiceJournal } from '@/lib/accounting';
import { WHOLESALE_ORDER_STATUS } from '@/lib/types';

type Tx = Prisma.TransactionClient;

/** Reads the wholesale approval threshold from Settings (minor units). */
async function approvalThresholdMinor(tx: Tx, orgId: string): Promise<number> {
  const row = await tx.setting.findFirst({ where: { orgId, key: 'wholesale' } });
  if (row) {
    try {
      const parsed = JSON.parse(row.value);
      const v = parsed?.requireApprovalOverMinor;
      if (typeof v === 'number' && v >= 0) return Math.round(v);
    } catch {
      /* malformed setting — fall back to default */
    }
  }
  return 1_000_000;
}

async function loadOrderDetail(tx: Tx, orgId: string, id: string) {
  const order = await tx.wholesaleOrder.findFirst({
    where: { id, orgId },
    include: {
      customer: {
        select: {
          id: true, code: true, name: true, businessName: true, phone: true, email: true,
          creditLimit: true, creditTermsDays: true, deliveryAddress: true, deliveryNotes: true,
          wholesaleStatus: true, priceList: { select: { id: true, name: true } },
        },
      },
      sourceLocation: { select: { id: true, code: true, name: true } },
      creator: { select: { id: true, name: true } },
      approver: { select: { id: true, name: true } },
      picker: { select: { id: true, name: true } },
      packer: { select: { id: true, name: true } },
      dispatcher: { select: { id: true, name: true } },
      lines: { include: { product: { select: { id: true, name: true, sku: true, unit: true } } } },
      events: { orderBy: { createdAt: 'asc' as const }, include: { user: { select: { name: true } } } },
      invoices: { orderBy: { issuedAt: 'desc' } },
    },
  });
  if (!order) return null;

  const threshold = await approvalThresholdMinor(tx, orgId);

  const payments = await tx.customerPaymentAllocation.findMany({
    where: { invoice: { wholesaleOrderId: id } },
    orderBy: { payment: { receivedAt: 'asc' } },
    include: {
      payment: { include: { receiver: { select: { name: true } } } },
      invoice: { select: { number: true } },
    },
  });

  return {
    id: order.id,
    code: order.code,
    type: order.type,
    status: order.status,
    fulfilment: order.fulfilment,
    requestedDate: order.requestedDate,
    notes: order.notes,
    subtotal: order.subtotal,
    discountTotal: order.discountTotal,
    taxTotal: order.taxTotal,
    total: order.total,
    paymentStatus: order.paymentStatus,
    branchId: order.branchId,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    deliveredAt: order.deliveredAt,
    invoicedAt: order.invoicedAt,
    approvalRequired: order.total > threshold,
    approvalThresholdMinor: threshold,
    customer: order.customer,
    sourceLocation: order.sourceLocation,
    createdById: order.creator?.id ?? null,
    createdByName: order.creator?.name ?? null,
    approvedByName: order.approver?.name ?? null,
    pickedByName: order.picker?.name ?? null,
    packedByName: order.packer?.name ?? null,
    dispatchedByName: order.dispatcher?.name ?? null,
    lines: order.lines.map((l) => ({
      id: l.id,
      productId: l.productId,
      productName: l.productName,
      sku: l.sku,
      unit: l.product.unit,
      qty: l.qty,
      unitPrice: l.unitPrice,
      discount: l.discount,
      lineTotal: l.lineTotal,
      qtyPicked: l.qtyPicked,
      qtyDispatched: l.qtyDispatched,
    })),
    events: order.events.map((e) => ({
      id: e.id,
      fromStatus: e.fromStatus,
      toStatus: e.toStatus,
      userName: e.user?.name ?? null,
      note: e.note,
      createdAt: e.createdAt,
    })),
    invoices: order.invoices.map((i) => ({
      id: i.id,
      number: i.number,
      status: i.status,
      total: i.total,
      amountPaid: i.amountPaid,
      dueDate: i.dueDate,
      issuedAt: i.issuedAt,
    })),
    payments: payments.map((a) => ({
      id: a.payment.id,
      allocationId: a.id,
      amount: a.amount,
      method: a.payment.method,
      reference: a.payment.reference,
      receivedAt: a.payment.receivedAt,
      receivedByName: a.payment.receiver?.name ?? null,
      invoiceNumber: a.invoice.number,
    })),
  };
}

/** Throws unless the caller may access this order under branch scoping. */
function assertBranchAccess(user: { branchId: string | null }, order: { branchId: string | null }) {
  if (user.branchId && order.branchId !== user.branchId) {
    throw new ApiError(403, 'BRANCH_FORBIDDEN', 'This order is fulfilled outside your branch.');
  }
}

async function recordEvent(tx: Tx, orderId: string, fromStatus: string | null, toStatus: string, userId: string, note?: string | null) {
  await tx.wholesaleOrderEvent.create({
    data: { orderId, fromStatus, toStatus, userId, note: note ?? null },
  });
}

// ---------- GET: order detail ----------

export const GET = route({ permission: 'wholesale.orders.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const order = await db.wholesaleOrder.findFirst({ where: { id: ctx.params.id, orgId }, select: { branchId: true } });
  if (!order) throw new ApiError(404, 'NOT_FOUND', 'Wholesale order not found.');
  assertBranchAccess(ctx.user, order);
  const detail = await loadOrderDetail(db, orgId, ctx.params.id);
  if (!detail) throw new ApiError(404, 'NOT_FOUND', 'Wholesale order not found.');
  return detail;
});

// ---------- PATCH: lifecycle actions ----------

const patchSchema = z.object({
  action: z.enum([
    'send_quote', 'submit', 'approve', 'reject', 'start_picking', 'record_pick',
    'pack', 'dispatch', 'deliver', 'invoice', 'complete', 'cancel',
  ]),
  reason: z.string().trim().max(500).nullish(),
  notes: z.string().trim().max(1000).nullish(),
  proofRef: z.string().trim().max(200).nullish(),
  deliveredAt: z.string().min(4).nullish(),
  picks: z
    .array(
      z.object({
        lineId: z.string().min(1),
        qtyPicked: z.number().int('Picked quantity must be a whole number.').min(0, 'Picked quantity cannot be negative.').max(1_000_000),
      }),
    )
    .max(200)
    .optional(),
});

export const PATCH = route({ permission: 'wholesale.orders.view' }, async (ctx) => {
  const input = validate(patchSchema, ctx.body);
  const orgId = ctx.user.orgId!;
  const userId = ctx.user.id;
  const id = ctx.params.id;
  const isSuperAdmin = ctx.user.isSuperAdmin;
  const hasPerm = (perm: string) => isSuperAdmin || ctx.user.permissions.includes(perm);

  const result = await db.$transaction(
    async (tx) => {
      const order = await tx.wholesaleOrder.findFirst({
        where: { id, orgId },
        include: { customer: true, lines: true },
      });
      if (!order) throw new ApiError(404, 'NOT_FOUND', 'Wholesale order not found.');
      assertBranchAccess(ctx.user, order);

      const isCreator = order.createdBy === userId;
      const requireStatus = (allowed: string[]) => {
        if (!allowed.includes(order.status)) {
          throw new ApiError(400, 'INVALID_STATUS', `This action requires status ${allowed.join(' or ')} (current: ${order.status}).`);
        }
      };
      const requireReason = () => {
        if (!input.reason || input.reason.trim().length < 3) {
          throw new ApiError(400, 'REASON_REQUIRED', 'A reason is required for this action.');
        }
      };

      switch (input.action) {
        // ---- quotation flow ----
        case 'send_quote': {
          requireStatus(['DRAFT']);
          if (order.type !== 'QUOTE') throw new ApiError(400, 'INVALID_STATUS', 'Only quotations can be sent.');
          if (!isCreator && !isSuperAdmin) {
            throw new ApiError(403, 'FORBIDDEN', 'Only the creator may send this quotation.');
          }
          await tx.wholesaleOrder.update({ where: { id }, data: { status: 'QUOTED' } });
          await recordEvent(tx, id, 'DRAFT', 'QUOTED', userId, input.notes ?? 'Quotation sent to customer');
          return { action: 'send_quote', code: order.code, status: 'QUOTED', type: order.type };
        }

        case 'submit': {
          requireStatus(['DRAFT', 'QUOTED']);
          if (!isCreator && !isSuperAdmin) {
            throw new ApiError(403, 'FORBIDDEN', 'Only the creator may record customer confirmation.');
          }
          await tx.wholesaleOrder.update({ where: { id }, data: { status: 'SUBMITTED' } });
          await recordEvent(tx, id, order.status, 'SUBMITTED', userId, input.notes ?? 'Customer confirmed the order');
          return { action: 'submit', code: order.code, status: 'SUBMITTED', type: order.type };
        }

        // ---- approval ----
        case 'approve': {
          requireStatus(['SUBMITTED']);
          if (!hasPerm('wholesale.orders.approve')) {
            throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to approve wholesale orders.');
          }
          if (isCreator && !isSuperAdmin) {
            throw new ApiError(403, 'APPROVAL_SEPARATION', 'You cannot approve your own order. Approval must be done by a different approver.');
          }
          // Quotations convert to fulfilable orders on approval.
          await tx.wholesaleOrder.update({
            where: { id },
            data: { status: 'APPROVED', approvedBy: userId, ...(order.type === 'QUOTE' ? { type: 'ORDER' } : {}) },
          });
          await recordEvent(
            tx, id, 'SUBMITTED', 'APPROVED', userId,
            input.notes ?? (order.type === 'QUOTE' ? 'Quotation approved — converted to wholesale order' : 'Order approved'),
          );
          return { action: 'approve', code: order.code, status: 'APPROVED', type: order.type === 'QUOTE' ? 'ORDER' : order.type };
        }

        case 'reject': {
          requireStatus(['SUBMITTED']);
          if (!hasPerm('wholesale.orders.approve')) {
            throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to reject wholesale orders.');
          }
          requireReason();
          await tx.wholesaleOrder.update({ where: { id }, data: { status: 'REJECTED' } });
          await recordEvent(tx, id, 'SUBMITTED', 'REJECTED', userId, `Rejected: ${input.reason}`);
          return { action: 'reject', code: order.code, status: 'REJECTED', reason: input.reason };
        }

        // ---- fulfilment ----
        case 'start_picking': {
          requireStatus(['APPROVED']);
          if (!hasPerm('warehouse.picking.manage')) {
            throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to manage picking.');
          }
          if (!order.sourceLocationId) {
            throw new ApiError(400, 'LOCATION_MISSING', 'This order has no source location configured.');
          }
          // Validate stock availability at the source location before picking starts.
          const shortages: { product: string; available: number; required: number }[] = [];
          for (const line of order.lines) {
            const bal = await tx.inventoryBalance.findFirst({
              where: { productId: line.productId, locationId: order.sourceLocationId },
            });
            const available = bal?.quantity ?? 0;
            if (available < line.qty) shortages.push({ product: `${line.productName} (${line.sku})`, available, required: line.qty });
          }
          if (shortages.length > 0) {
            throw new ApiError(400, 'INSUFFICIENT_STOCK', 'Insufficient stock at the source location.', shortages);
          }
          await tx.wholesaleOrder.update({ where: { id }, data: { status: 'PICKING', pickedBy: userId } });
          await recordEvent(tx, id, 'APPROVED', 'PICKING', userId, input.notes ?? 'Picking started');
          return { action: 'start_picking', code: order.code, status: 'PICKING' };
        }

        case 'record_pick': {
          requireStatus(['PICKING']);
          if (!hasPerm('warehouse.picking.manage')) {
            throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to manage picking.');
          }
          if (!input.picks || input.picks.length === 0) {
            throw new ApiError(400, 'VALIDATION_ERROR', 'Provide at least one pick line.');
          }
          const lineMap = new Map(order.lines.map((l) => [l.id, l]));
          const shortPicks: string[] = [];
          for (const pick of input.picks) {
            const line = lineMap.get(pick.lineId);
            if (!line) throw new ApiError(400, 'VALIDATION_ERROR', 'Pick references a line that is not part of this order.');
            if (pick.qtyPicked > line.qty) {
              throw new ApiError(400, 'VALIDATION_ERROR', `Picked quantity for ${line.productName} exceeds the ordered quantity (${line.qty}).`);
            }
            if (pick.qtyPicked < line.qty) shortPicks.push(`${line.productName}: ${pick.qtyPicked}/${line.qty}`);
            await tx.wholesaleOrderLine.update({ where: { id: line.id }, data: { qtyPicked: pick.qtyPicked } });
          }
          const totalPicked = input.picks.reduce((s, p) => s + p.qtyPicked, 0);
          const note = shortPicks.length > 0 ? `Short pick — ${shortPicks.join('; ')}` : `Picked ${totalPicked} units`;
          await recordEvent(tx, id, 'PICKING', 'PICKING', userId, note);
          return { action: 'record_pick', code: order.code, status: 'PICKING', picked: totalPicked, shortPicks };
        }

        case 'pack': {
          requireStatus(['PICKING']);
          if (!hasPerm('warehouse.packing.manage')) {
            throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to manage packing.');
          }
          // Lines without a recorded pick default to the ordered quantity.
          let autoFilled = 0;
          for (const line of order.lines) {
            if (line.qtyPicked === 0) {
              await tx.wholesaleOrderLine.update({ where: { id: line.id }, data: { qtyPicked: line.qty } });
              autoFilled += 1;
            }
          }
          await tx.wholesaleOrder.update({ where: { id }, data: { status: 'PACKED', packedBy: userId } });
          await recordEvent(tx, id, 'PICKING', 'PACKED', userId, autoFilled > 0 ? `Packed (${autoFilled} line(s) defaulted to ordered qty)` : 'Packed and ready for dispatch');
          return { action: 'pack', code: order.code, status: 'PACKED', autoFilled };
        }

        case 'dispatch': {
          requireStatus(['PACKED']);
          if (!hasPerm('warehouse.dispatch.manage')) {
            throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to dispatch orders.');
          }
          if (!order.sourceLocationId) {
            throw new ApiError(400, 'LOCATION_MISSING', 'This order has no source location configured.');
          }
          const locationId = order.sourceLocationId;

          let costTotal = 0;
          for (const line of order.lines) {
            const qtyToDispatch = line.qtyPicked > 0 ? line.qtyPicked : line.qty;
            if (qtyToDispatch <= 0) continue;
            const product = await tx.product.findUnique({ where: { id: line.productId } });
            if (!product) throw new ApiError(500, 'INTERNAL', `Product for line ${line.sku} is missing.`);

            // Final stock validation before any movement is applied.
            const bal = await tx.inventoryBalance.findFirst({ where: { productId: line.productId, locationId } });
            if ((bal?.quantity ?? 0) < qtyToDispatch) {
              throw new ApiError(400, 'INSUFFICIENT_STOCK', `Insufficient stock for ${line.productName} (available: ${bal?.quantity ?? 0}, required: ${qtyToDispatch}).`);
            }

            if (product.trackBatches) {
              const allocations = await allocateBatchesFEFO(tx, line.productId, locationId, qtyToDispatch);
              let viaBatches = 0;
              for (const alloc of allocations) {
                await applyStockMovement(tx, {
                  orgId, productId: line.productId, locationId, batchId: alloc.batchId,
                  type: 'SALE', quantity: -alloc.qty, refType: 'WholesaleOrder', refId: order.id,
                  reason: `Dispatch ${order.code}`, userId,
                });
                viaBatches += alloc.qty;
              }
              if (viaBatches < qtyToDispatch) {
                // Remainder drawn from untracked stock at the same location.
                await applyStockMovement(tx, {
                  orgId, productId: line.productId, locationId, batchId: null,
                  type: 'SALE', quantity: -(qtyToDispatch - viaBatches), refType: 'WholesaleOrder', refId: order.id,
                  reason: `Dispatch ${order.code} (untracked)`, userId,
                });
              }
            } else {
              await applyStockMovement(tx, {
                orgId, productId: line.productId, locationId, batchId: null,
                type: 'SALE', quantity: -qtyToDispatch, refType: 'WholesaleOrder', refId: order.id,
                reason: `Dispatch ${order.code}`, userId,
              });
            }

            await tx.wholesaleOrderLine.update({ where: { id: line.id }, data: { qtyDispatched: qtyToDispatch } });
            costTotal += qtyToDispatch * product.costPrice;
          }

          await tx.wholesaleOrder.update({
            where: { id },
            data: { status: 'DISPATCHED', dispatchedBy: userId, costTotal },
          });
          await recordEvent(tx, id, 'PACKED', 'DISPATCHED', userId, input.notes ?? 'Dispatched from source location');
          return { action: 'dispatch', code: order.code, status: 'DISPATCHED', costTotal };
        }

        case 'deliver': {
          requireStatus(['DISPATCHED']);
          if (!hasPerm('wholesale.delivery.manage')) {
            throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to confirm deliveries.');
          }
          const deliveredAt = input.deliveredAt ? new Date(input.deliveredAt) : new Date();
          if (Number.isNaN(deliveredAt.getTime())) throw new ApiError(400, 'VALIDATION_ERROR', 'Delivery date is invalid.');
          const noteParts = ['Delivery confirmed'];
          if (input.proofRef) noteParts.push(`proof: ${input.proofRef}`);
          if (input.notes) noteParts.push(input.notes);
          await tx.wholesaleOrder.update({ where: { id }, data: { status: 'DELIVERED', deliveredAt } });
          await recordEvent(tx, id, 'DISPATCHED', 'DELIVERED', userId, noteParts.join(' — '));
          return { action: 'deliver', code: order.code, status: 'DELIVERED', deliveredAt };
        }

        // ---- invoicing ----
        case 'invoice': {
          requireStatus(['DISPATCHED', 'DELIVERED']);
          if (!hasPerm('wholesale.invoices.manage')) {
            throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to issue invoices.');
          }
          const existing = await tx.invoice.findFirst({ where: { wholesaleOrderId: id } });
          if (existing) throw new ApiError(409, 'ALREADY_INVOICED', `Invoice ${existing.number} already exists for this order.`);

          const number = await nextCode(tx, orgId, 'invoice', 'INV');
          const termsDays = order.customer.creditTermsDays > 0 ? order.customer.creditTermsDays : 30;
          const dueDate = new Date(Date.now() + termsDays * 24 * 3600 * 1000);

          // Sweep the customer's UNALLOCATED payments (FIFO) — cash settled before
          // invoicing is applied immediately so the invoice can be born PAID.
          const payments = await tx.customerPayment.findMany({
            where: { customerId: order.customerId, orgId },
            include: { allocations: true },
            orderBy: { receivedAt: 'asc' },
          });
          const unallocated = payments
            .map((p) => ({ id: p.id, remaining: p.amount - p.allocations.reduce((s, a) => s + a.amount, 0) }))
            .filter((p) => p.remaining > 0);
          const availableCredit = unallocated.reduce((s, p) => s + p.remaining, 0);
          const applied = Math.min(availableCredit, order.total);

          const invoice = await tx.invoice.create({
            data: {
              orgId,
              customerId: order.customerId,
              wholesaleOrderId: id,
              number,
              status: applied >= order.total ? 'PAID' : applied > 0 ? 'PARTIALLY_PAID' : 'UNPAID',
              total: order.total,
              amountPaid: applied,
              dueDate,
            },
          });

          let left = applied;
          for (const p of unallocated) {
            if (left <= 0) break;
            const take = Math.min(p.remaining, left);
            await tx.customerPaymentAllocation.create({
              data: { paymentId: p.id, invoiceId: invoice.id, amount: take },
            });
            left -= take;
          }

          // Full credit invoice: Dr AR / Cr Revenue (+tax). Payments clear AR separately.
          await postInvoiceJournal(tx, {
            orgId, invoiceId: invoice.id, number, total: order.total, taxTotal: order.taxTotal, userId,
          });

          await tx.wholesaleOrder.update({
            where: { id },
            data: {
              status: 'INVOICED',
              invoicedAt: new Date(),
              paymentStatus: applied >= order.total ? 'PAID' : applied > 0 ? 'PARTIAL' : 'UNPAID',
            },
          });
          await recordEvent(
            tx, id, order.status, 'INVOICED', userId,
            `Invoice ${number} issued${applied >= order.total ? ' — paid in full' : applied > 0 ? ` — GH₵ ${(applied / 100).toFixed(2)} applied from payments on account` : ''}`,
          );
          return { action: 'invoice', code: order.code, status: 'INVOICED', invoiceNumber: number, invoiceStatus: invoice.status, amountPaid: applied, dueDate };
        }

        case 'complete': {
          requireStatus(['INVOICED']);
          if (!hasPerm('wholesale.invoices.manage')) {
            throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to complete orders.');
          }
          const invoices = await tx.invoice.findMany({ where: { wholesaleOrderId: id } });
          if (invoices.length === 0) throw new ApiError(400, 'NOT_INVOICED', 'This order has no invoice yet.');
          const unpaid = invoices.filter((i) => i.amountPaid < i.total);
          if (unpaid.length > 0) {
            throw new ApiError(400, 'NOT_FULLY_PAID', `Cannot complete: invoice ${unpaid[0].number} still has GH₵ ${((unpaid[0].total - unpaid[0].amountPaid) / 100).toFixed(2)} outstanding.`);
          }
          await tx.wholesaleOrder.update({ where: { id }, data: { status: 'COMPLETED', paymentStatus: 'PAID' } });
          await recordEvent(tx, id, 'INVOICED', 'COMPLETED', userId, input.notes ?? 'Invoice settled in full — order completed');
          return { action: 'complete', code: order.code, status: 'COMPLETED' };
        }

        // ---- cancellation ----
        case 'cancel': {
          requireStatus(['DRAFT', 'QUOTED', 'SUBMITTED', 'APPROVED', 'PICKING', 'PACKED']);
          requireReason();
          const creatorMayCancel = isCreator && (order.status === 'DRAFT' || order.status === 'QUOTED');
          if (!creatorMayCancel && !hasPerm('wholesale.orders.approve')) {
            throw new ApiError(403, 'FORBIDDEN', 'Only the creator (own draft/quoted orders) or an approver may cancel this order.');
          }
          // Stock only moves at dispatch, so pre-dispatch cancellation has no stock impact.
          await tx.wholesaleOrder.update({ where: { id }, data: { status: 'CANCELLED' } });
          await recordEvent(tx, id, order.status, 'CANCELLED', userId, `Cancelled: ${input.reason}`);
          return { action: 'cancel', code: order.code, status: 'CANCELLED', reason: input.reason };
        }
      }
    },
    { timeout: 30000 },
  );

  const AUDIT_ACTIONS: Record<string, string> = {
    send_quote: 'wholesale.order.quote_sent',
    submit: 'wholesale.order.submitted',
    approve: 'wholesale.order.approved',
    reject: 'wholesale.order.rejected',
    start_picking: 'wholesale.order.picking_started',
    record_pick: 'wholesale.order.picked',
    pack: 'wholesale.order.packed',
    dispatch: 'wholesale.order.dispatched',
    deliver: 'wholesale.order.delivered',
    invoice: 'wholesale.order.invoiced',
    complete: 'wholesale.order.completed',
    cancel: 'wholesale.order.cancelled',
  };
  await audit({
    orgId,
    userId,
    action: AUDIT_ACTIONS[result.action],
    entityType: 'WholesaleOrder',
    entityId: id,
    reason: input.reason ?? undefined,
    meta: { code: (result as any).code, status: (result as any).status, action: result.action },
  });

  const detail = await loadOrderDetail(db, orgId, id);
  return { result, order: detail };
});
