// Repent Enterprise — order parcels & packaging labels (e-commerce Task 54).
// Developed and Powered by KINGSTECH PLC.
//
// The packaging workflow for online orders: staff create exactly ONE parcel
// per order when they pack the goods, print a label (CODE128 barcode + QR,
// both encoding the merchant-unique parcel code) and paste it on the
// packaging. The label carries the ORDER's snapshotted customer/fulfilment
// data through the relation — never a copy — so it always matches the record.
//
// HONEST DESIGN:
//   - One parcel per order (unique orderId) — the second create honestly
//     refuses; the label queue is never ambiguous.
//   - Parcels exist only for orders of THIS org, resolved server-side; codes
//     are never accepted from the client.
//   - Status flow CREATED → PACKED → DISPATCHED with per-step guards and an
//     audit row each; a CANCELLED order voids its parcel (the row stays as
//     the audit trail, never deleted).
//   - Label printing is recorded honestly: printedCount + lastPrintedAt.
//   - Permissions live at the route layer (orders.view / orders.manage) —
//     packaging is order fulfilment, not a new permission silo.
import { db } from '@/lib/db';
import { ApiError, audit } from '@/lib/api';
import { nextShopParcelNumber } from '@/lib/numbering';

export const PARCEL_STATUSES = ['CREATED', 'PACKED', 'DISPATCHED', 'VOID'] as const;
export type ParcelStatus = (typeof PARCEL_STATUSES)[number];

/** Parcel projection used by the admin queue + order detail + customer page. */
export type ParcelSummary = {
  id: string;
  code: string;
  status: ParcelStatus;
  weightGrams: number | null;
  notes: string | null;
  printedCount: number;
  lastPrintedAt: Date | null;
  packedAt: Date | null;
  dispatchedAt: Date | null;
  createdAt: Date;
};

/** Full label payload — the parcel plus everything the label prints
 * (all of it order-snapshot data, never live stock figures). */
export type ParcelDetail = ParcelSummary & {
  orderId: string;
  orderNumber: string;
  orderStatus: string;
  fulfilment: 'PICKUP' | 'DELIVERY';
  customerName: string;
  customerPhone: string;
  address: string | null;
  branchName: string | null;
  deliveryZoneName: string | null;
  note: string | null;
  itemCount: number;
  itemsTotal: number;
  items: { name: string; quantity: number }[];
  packedByName: string | null;
  createdByName: string | null;
};

export async function createOrderParcel(
  orgId: string,
  userId: string | null,
  orderId: string,
  input: { weightGrams?: number | null; notes?: string | null }
): Promise<ParcelSummary> {
  const order = await db.shopOrder.findFirst({
    where: { id: orderId, orgId },
    select: { id: true, number: true, status: true },
  });
  if (!order) throw new ApiError(404, 'ORDER_NOT_FOUND', 'That order was not found.');
  if (order.status === 'CANCELLED') {
    throw new ApiError(409, 'ORDER_CANCELLED', 'A cancelled order cannot be packed — its stock was released.');
  }
  const existing = await db.shopOrderParcel.findFirst({ where: { orderId: order.id }, select: { id: true } });
  if (existing) {
    throw new ApiError(409, 'PARCEL_ALREADY_EXISTS', 'This order already has a parcel — print its label from the parcel record.');
  }

  const weightGrams =
    input.weightGrams === null || input.weightGrams === undefined || Number.isNaN(Number(input.weightGrams))
      ? null
      : Math.max(1, Math.min(500_000, Math.round(Number(input.weightGrams))));
  const notes = input.notes?.trim() ? input.notes.trim().slice(0, 300) : null;

  const parcel = await db.$transaction(async (tx) => {
    const code = await nextShopParcelNumber(tx, orgId);
    return tx.shopOrderParcel.create({
      data: {
        orgId,
        code,
        orderId: order.id,
        orderNumber: order.number,
        status: 'CREATED',
        weightGrams,
        notes,
        createdById: userId,
      },
    });
  });

  await audit({
    orgId,
    userId: userId ?? undefined,
    action: 'ecommerce.parcel.created',
    entityType: 'ShopOrderParcel',
    entityId: parcel.id,
    meta: { code: parcel.code, order: order.number },
  });

  return toSummary(parcel);
}

/** One-step status transitions with honest guards. */
export async function transitionOrderParcel(
  orgId: string,
  userId: string | null,
  parcelId: string,
  action: 'PACK' | 'DISPATCH'
): Promise<ParcelSummary> {
  const parcel = await db.shopOrderParcel.findFirst({
    where: { id: parcelId, orgId },
    select: { id: true, code: true, status: true, orderId: true, orderNumber: true },
  });
  if (!parcel) throw new ApiError(404, 'PARCEL_NOT_FOUND', 'That parcel was not found.');
  if (parcel.status === 'VOID') {
    throw new ApiError(409, 'PARCEL_VOID', 'This parcel was voided with its cancelled order.');
  }
  if (action === 'PACK') {
    if (parcel.status !== 'CREATED') {
      throw new ApiError(409, 'NO_CHANGE', 'The parcel is already packed.');
    }
    const updated = await db.shopOrderParcel.update({
      where: { id: parcel.id },
      data: { status: 'PACKED', packedAt: new Date(), packedById: userId },
    });
    await audit({
      orgId,
      userId: userId ?? undefined,
      action: 'ecommerce.parcel.packed',
      entityType: 'ShopOrderParcel',
      entityId: parcel.id,
      meta: { code: parcel.code, order: parcel.orderNumber },
    });
    return toSummary(updated);
  }
  // DISPATCH
  if (parcel.status !== 'PACKED') {
    throw new ApiError(
      409,
      'PARCEL_NOT_PACKED',
      'Pack the parcel before dispatching it — the label goes on the sealed package.'
    );
  }
  const updated = await db.shopOrderParcel.update({
    where: { id: parcel.id },
    data: { status: 'DISPATCHED', dispatchedAt: new Date() },
  });
  await audit({
    orgId,
    userId: userId ?? undefined,
    action: 'ecommerce.parcel.dispatched',
    entityType: 'ShopOrderParcel',
    entityId: parcel.id,
    meta: { code: parcel.code, order: parcel.orderNumber },
  });
  return toSummary(updated);
}

/** Honest reprint ledger — counters only, never fabricated. */
export async function recordParcelPrinted(orgId: string, parcelId: string): Promise<ParcelSummary> {
  const parcel = await db.shopOrderParcel.findFirst({ where: { id: parcelId, orgId }, select: { id: true } });
  if (!parcel) throw new ApiError(404, 'PARCEL_NOT_FOUND', 'That parcel was not found.');
  const updated = await db.shopOrderParcel.update({
    where: { id: parcel.id },
    data: { printedCount: { increment: 1 }, lastPrintedAt: new Date() },
  });
  return toSummary(updated);
}

/** Void a parcel when its order is cancelled (called inside the order-cancel
 * transaction by orders.ts — hence the tx parameter). Best-effort by design:
 * a missing parcel is fine (not every order gets packed). */
export async function voidParcelsForOrder(
  tx: import('@prisma/client').Prisma.TransactionClient,
  orderId: string
): Promise<void> {
  await tx.shopOrderParcel.updateMany({
    where: { orderId, status: { not: 'VOID' } },
    data: { status: 'VOID' },
  });
}

export type ParcelListRow = ParcelSummary & {
  orderNumber: string;
  orderStatus: string;
  fulfilment: 'PICKUP' | 'DELIVERY';
  customerName: string;
  customerPhone: string;
  itemCount: number;
};

export async function listOrderParcels(
  orgId: string,
  opts: { status?: string; q?: string; page: number; pageSize: number }
): Promise<{ items: ParcelListRow[]; total: number; page: number; pageSize: number }> {
  const take = Math.min(100, Math.max(1, opts.pageSize));
  const page = Math.max(1, opts.page);
  const q = opts.q?.trim();
  const where = {
    orgId,
    ...(opts.status && PARCEL_STATUSES.includes(opts.status as ParcelStatus) ? { status: opts.status } : {}),
    ...(q
      ? {
          OR: [
            { code: { contains: q, mode: 'insensitive' as const } },
            { orderNumber: { contains: q, mode: 'insensitive' as const } },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    db.shopOrderParcel.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take,
      skip: (page - 1) * take,
      select: {
        id: true, code: true, status: true, weightGrams: true, notes: true, printedCount: true,
        lastPrintedAt: true, packedAt: true, dispatchedAt: true, createdAt: true,
        order: {
          select: {
            number: true, status: true, fulfilment: true, customerName: true, customerPhone: true, itemCount: true,
          },
        },
      },
    }),
    db.shopOrderParcel.count({ where }),
  ]);
  return {
    items: rows.map((r) => ({
      ...toSummary(r),
      orderNumber: r.order.number,
      orderStatus: r.order.status,
      fulfilment: r.order.fulfilment as 'PICKUP' | 'DELIVERY',
      customerName: r.order.customerName,
      customerPhone: r.order.customerPhone,
      itemCount: r.order.itemCount,
    })),
    total,
    page,
    pageSize: take,
  };
}

export async function getOrderParcel(orgId: string, id: string): Promise<ParcelDetail> {
  const p = await db.shopOrderParcel.findFirst({
    where: { id, orgId },
    select: {
      id: true, code: true, status: true, weightGrams: true, notes: true, printedCount: true,
      lastPrintedAt: true, packedAt: true, dispatchedAt: true, createdAt: true,
      orderId: true,
      createdBy: { select: { name: true } },
      packedBy: { select: { name: true } },
      order: {
        select: {
          id: true, number: true, status: true, fulfilment: true, customerName: true, customerPhone: true,
          address: true, deliveryZoneName: true, note: true, itemCount: true, itemsTotal: true,
          branch: { select: { name: true } },
          items: { orderBy: { name: 'asc' }, select: { name: true, quantity: true } },
        },
      },
    },
  });
  if (!p) throw new ApiError(404, 'PARCEL_NOT_FOUND', 'That parcel was not found.');
  return {
    id: p.id,
    code: p.code,
    status: p.status as ParcelStatus,
    weightGrams: p.weightGrams,
    notes: p.notes,
    printedCount: p.printedCount,
    lastPrintedAt: p.lastPrintedAt,
    packedAt: p.packedAt,
    dispatchedAt: p.dispatchedAt,
    createdAt: p.createdAt,
    orderId: p.order.id,
    orderNumber: p.order.number,
    orderStatus: p.order.status,
    fulfilment: p.order.fulfilment as ParcelDetail['fulfilment'],
    customerName: p.order.customerName,
    customerPhone: p.order.customerPhone,
    address: p.order.address,
    branchName: p.order.branch?.name ?? null,
    deliveryZoneName: p.order.deliveryZoneName,
    note: p.order.note,
    itemCount: p.order.itemCount,
    itemsTotal: p.order.itemsTotal,
    items: p.order.items,
    packedByName: p.packedBy?.name ?? null,
    createdByName: p.createdBy?.name ?? null,
  };
}

/** The parcel attached to an order, if any (order detail + customer page). */
export async function parcelForOrder(orgId: string, orderId: string): Promise<ParcelSummary | null> {
  const parcel = await db.shopOrderParcel.findFirst({
    where: { orderId, orgId },
    orderBy: { createdAt: 'desc' },
  });
  return parcel ? toSummary(parcel) : null;
}

function toSummary(p: {
  id: string;
  code: string;
  status: string;
  weightGrams: number | null;
  notes: string | null;
  printedCount: number;
  lastPrintedAt: Date | null;
  packedAt: Date | null;
  dispatchedAt: Date | null;
  createdAt: Date;
}): ParcelSummary {
  return {
    id: p.id,
    code: p.code,
    status: p.status as ParcelStatus,
    weightGrams: p.weightGrams,
    notes: p.notes,
    printedCount: p.printedCount,
    lastPrintedAt: p.lastPrintedAt,
    packedAt: p.packedAt,
    dispatchedAt: p.dispatchedAt,
    createdAt: p.createdAt,
  };
}
