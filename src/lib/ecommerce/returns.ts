// Repent Enterprise — online return requests (e-commerce Stage 7).
// Developed and Powered by KINGSTECH PLC.
//
// The roadmap's "online returns/refunds" — the customer-facing RA flow that
// the POS Returns module never had. A SIGNED-IN customer requests a return
// from their order detail on a COMPLETED order: they tick the items coming
// back (with quantities, bounded by what was actually on the order) and give
// a reason. Staff see the queue (Online Shop → Returns), resolve or reject
// with a note the customer sees, and are pointed at the HONEST settlement
// paths: goods re-enter stock ONLY through the existing inspected POS Returns
// flow; refunds for online-paid orders stay provider-level (Paystack), and
// COD refunds are settled in person. This module tracks the REQUEST — it
// never restocks and never refunds by itself.
import { db } from '@/lib/db';
import { notifyReturnDecision } from '@/lib/ecommerce/customer-notifications';
import { ApiError, audit } from '@/lib/api';
import { notify } from '@/lib/notifications';
import { shopOrderTotal } from '@/lib/ecommerce/payments';

export const RETURN_REQUEST_STATUSES = ['OPEN', 'RESOLVED', 'REJECTED'] as const;
export type ReturnRequestStatus = (typeof RETURN_REQUEST_STATUSES)[number];

export type ReturnRequestItem = { name: string; quantity: number };

export type PublicReturnRequest = {
  id: string;
  orderNumber: string;
  items: ReturnRequestItem[];
  reason: string;
  status: ReturnRequestStatus;
  staffNote: string | null;
  createdAt: Date;
};

function parseItems(json: string): ReturnRequestItem[] {
  try {
    const v = JSON.parse(json);
    if (!Array.isArray(v)) return [];
    return v
      .filter((it) => it && typeof it === 'object' && typeof (it as ReturnRequestItem).name === 'string')
      .map((it) => ({ name: String((it as ReturnRequestItem).name).slice(0, 200), quantity: Math.max(1, Math.floor(Number((it as ReturnRequestItem).quantity) || 1)) }))
      .slice(0, 50);
  } catch {
    return [];
  }
}

/** A customer's own return request for one order (or none). */
export async function getReturnRequestForOrder(
  orgId: string,
  customerId: string,
  orderId: string
): Promise<PublicReturnRequest | null> {
  const row = await db.shopReturnRequest.findFirst({
    where: { orgId, customerId, orderId },
    orderBy: { createdAt: 'desc' },
  });
  if (!row) return null;
  return {
    id: row.id,
    orderNumber: row.orderNumber,
    items: parseItems(row.items),
    reason: row.reason,
    status: row.status as ReturnRequestStatus,
    staffNote: row.staffNote,
    createdAt: new Date(row.createdAt),
  };
}

/**
 * Create a return request on the customer's OWN COMPLETED order. Items are
 * re-read from the order (server-authoritative) and snapshotted as JSON.
 */
export async function createReturnRequest(
  orgId: string,
  customer: { id: string; name: string; email: string },
  orderNumber: string,
  requestedItems: { itemId: string; quantity: number }[],
  reason: string
): Promise<PublicReturnRequest> {
  const cleanReason = reason.trim();
  if (cleanReason.length < 5 || cleanReason.length > 600) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Please tell us why you are returning the items (5–600 characters).');
  }
  if (!Array.isArray(requestedItems) || requestedItems.length === 0) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Please tick at least one item to return.');
  }

  const order = await db.shopOrder.findFirst({
    where: { orgId, customerId: customer.id, number: orderNumber, status: 'COMPLETED' },
    select: { id: true, number: true, items: { select: { id: true, name: true, quantity: true } } },
  });
  if (!order) {
    throw new ApiError(404, 'ORDER_NOT_FOUND', 'Return requests are for your completed orders only.');
  }

  const existing = await db.shopReturnRequest.findFirst({ where: { orderId: order.id }, select: { id: true } });
  if (existing) {
    throw new ApiError(409, 'RETURN_ALREADY_REQUESTED', 'A return request already exists for this order — our team is on it.');
  }

  // Server-authoritative item snapshot: only items from THIS order, quantity
  // bounded by the ordered quantity. Unknown ids are refused honestly.
  const byId = new Map(order.items.map((it) => [it.id, it]));
  const items: ReturnRequestItem[] = [];
  for (const req of requestedItems.slice(0, 50)) {
    const line = byId.get(String(req.itemId));
    if (!line) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'One of the selected items does not belong to this order.');
    }
    const qty = Math.floor(Number(req.quantity));
    if (!Number.isInteger(qty) || qty < 1 || qty > line.quantity) {
      throw new ApiError(400, 'VALIDATION_ERROR', `Please return between 1 and ${line.quantity} of ${line.name}.`);
    }
    items.push({ name: line.name, quantity: qty });
  }

  const created = await db.shopReturnRequest.create({
    data: {
      orgId,
      orderId: order.id,
      orderNumber: order.number,
      customerId: customer.id,
      items: JSON.stringify(items),
      reason: cleanReason,
      status: 'OPEN',
    },
  });

  await audit({
    orgId,
    action: 'ecommerce.return.requested',
    entityType: 'ShopReturnRequest',
    entityId: created.id,
    meta: { number: order.number, items: items.map((i) => `${i.name} ×${i.quantity}`).join(', ') },
  });

  await notify({
    orgId,
    event: 'RETURN_REQUESTED',
    title: `Return requested — order ${order.number}`,
    body: `${customer.name} requested a return on completed order ${order.number}: ${items.map((i) => `${i.name} ×${i.quantity}`).join(', ')}. Reason: ${cleanReason.slice(0, 200)}. Process it in Online Shop → Returns.`,
    link: '#ecommerce',
  }).catch(() => null);

  return {
    id: created.id,
    orderNumber: created.orderNumber,
    items,
    reason: created.reason,
    status: 'OPEN',
    staffNote: null,
    createdAt: new Date(created.createdAt),
  };
}

// ---------------------------------------------------------------------------
// Admin (resolution queue)
// ---------------------------------------------------------------------------

export type AdminReturnRow = {
  id: string;
  orderNumber: string;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string;
  items: ReturnRequestItem[];
  reason: string;
  status: ReturnRequestStatus;
  staffNote: string | null;
  orderTotal: number;
  paymentMethod: string;
  createdAt: Date;
};

export async function listReturnRequests(
  orgId: string,
  opts: { status?: string; page: number; pageSize: number }
): Promise<{ items: AdminReturnRow[]; total: number; page: number; pageSize: number }> {
  const take = Math.min(100, Math.max(1, opts.pageSize));
  const page = Math.max(1, opts.page);
  const where = {
    orgId,
    ...(opts.status && RETURN_REQUEST_STATUSES.includes(opts.status as ReturnRequestStatus) ? { status: opts.status } : {}),
  };
  const [rows, total] = await Promise.all([
    db.shopReturnRequest.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take,
      skip: (page - 1) * take,
      select: {
        id: true, orderNumber: true, items: true, reason: true, status: true, staffNote: true, createdAt: true,
        order: { select: { customerName: true, customerPhone: true, customerEmail: true, paymentMethod: true, itemsTotal: true, deliveryFee: true, discountAmount: true, promotionDiscount: true } },
      },
    }),
    db.shopReturnRequest.count({ where }),
  ]);
  return {
    items: rows.map((r) => ({
      id: r.id,
      orderNumber: r.orderNumber,
      customerName: r.order.customerName,
      customerEmail: r.order.customerEmail,
      customerPhone: r.order.customerPhone,
      items: parseItems(r.items),
      reason: r.reason,
      status: r.status as ReturnRequestStatus,
      staffNote: r.staffNote,
      orderTotal: shopOrderTotal(r.order),
      paymentMethod: r.order.paymentMethod,
      createdAt: new Date(r.createdAt),
    })),
    total,
    page,
    pageSize: take,
  };
}

/**
 * Resolve or reject an OPEN request with the note the customer will see.
 * Staff are reminded (in the UI copy) to process the goods through POS
 * Returns and refunds through the honest per-payment-method path.
 */
export async function resolveReturnRequest(
  orgId: string,
  userId: string | null,
  id: string,
  toStatusRaw: string,
  staffNote: string
): Promise<void> {
  if (toStatusRaw !== 'RESOLVED' && toStatusRaw !== 'REJECTED') {
    throw new ApiError(400, 'INVALID_STATUS', 'A return request can only be resolved or rejected.');
  }
  const note = staffNote.trim();
  if (note.length < 3 || note.length > 400) {
    throw new ApiError(400, 'NOTE_REQUIRED', 'Please write a short note for the customer (3–400 characters).');
  }
  const row = await db.shopReturnRequest.findFirst({ where: { id, orgId }, select: { id: true, status: true, orderNumber: true, customerId: true } });
  if (!row) throw new ApiError(404, 'RETURN_NOT_FOUND', 'That return request was not found.');
  if (row.status !== 'OPEN') {
    throw new ApiError(400, 'NO_CHANGE', `This request is already ${row.status.toLowerCase()}.`);
  }
  await db.shopReturnRequest.update({ where: { id }, data: { status: toStatusRaw, staffNote: note } });
  await audit({
    orgId,
    userId: userId ?? undefined,
    action: toStatusRaw === 'RESOLVED' ? 'ecommerce.return.resolved' : 'ecommerce.return.rejected',
    entityType: 'ShopReturnRequest',
    entityId: id,
    meta: { number: row.orderNumber, note },
  });
  // Task 60 — the decision lands in the customer's in-app bell the moment it
  // is saved, carrying the same note they will see on the order page.
  await notifyReturnDecision(
    orgId,
    row.customerId,
    row.orderNumber,
    toStatusRaw === 'RESOLVED' ? 'RESOLVED' : 'REJECTED',
    note
  );
}
