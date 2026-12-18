// Repent Enterprise — online order-intent service (e-commerce Stage 3).
// Developed and Powered by KINGTECH PLC.
//
// ORDER-INTENT, not fulfilment: a customer places an order from the public
// storefront; staff work it in the POS (#/ecommerce → Orders). No stock is
// reserved here and no payment is taken online — those arrive in Stages 4–5.
// What this stage guarantees honestly:
//   - Prices/totals are ALWAYS server-computed at placement (integer pesewas)
//     and SNAPSHOTTED onto the order lines — later price changes or product
//     deletion never rewrite a placed order's history.
//   - Out-of-stock / unpublished / deactivated lines block placement with a
//     409 UNAVAILABLE_ITEMS listing the offending slugs (the cart keeps them).
//   - Every placement gets an atomic ORD-000001-style number (offline-safe
//     numbering), a PLACED timeline event, and a NEW_ORDER notification
//     (dispatched via after() by the route — never delaying the response).
//   - Staff transitions follow a strict state machine; every transition is
//     timeline-evented and audit-logged. Cancellation requires a reason.
import { db } from '@/lib/db';
import { ApiError, audit } from '@/lib/api';
import { nextCode, CODE_PREFIX } from '@/lib/numbering';

export const SHOP_ORDER_STATUSES = ['PENDING', 'CONFIRMED', 'READY', 'COMPLETED', 'CANCELLED'] as const;
export type ShopOrderStatus = (typeof SHOP_ORDER_STATUSES)[number];

export const SHOP_ORDER_FULFILMENT = ['PICKUP', 'DELIVERY'] as const;
export type ShopOrderFulfilment = (typeof SHOP_ORDER_FULFILMENT)[number];

/** Allowed staff transitions (PENDING/PLACED is set by placement, not staff). */
const TRANSITIONS: Record<ShopOrderStatus, ShopOrderStatus[]> = {
  PENDING: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['READY', 'CANCELLED'],
  READY: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
};

export function orderStatusMeta(status: string): { label: string; tone: 'slate' | 'green' | 'amber' | 'rose' | 'sky' | 'navy' } {
  switch (status) {
    case 'PENDING': return { label: 'Pending', tone: 'amber' };
    case 'CONFIRMED': return { label: 'Confirmed', tone: 'sky' };
    case 'READY': return { label: 'Ready', tone: 'navy' };
    case 'COMPLETED': return { label: 'Completed', tone: 'green' };
    case 'CANCELLED': return { label: 'Cancelled', tone: 'rose' };
    default: return { label: status, tone: 'slate' };
  }
}

export type PlaceOrderInput = {
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  fulfilment: ShopOrderFulfilment;
  address: string | null;
  note: string | null;
};

const PHONE_RE = /^[0-9+()\s-]{7,20}$/;

export function validatePlaceOrderInput(input: PlaceOrderInput) {
  const name = input.customerName.trim();
  if (name.length < 2 || name.length > 120) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Please provide your full name (2–120 characters).');
  }
  const phone = input.customerPhone.trim();
  if (!PHONE_RE.test(phone)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Please provide a valid phone number we can call to confirm your order.');
  }
  if (input.customerEmail && input.customerEmail.trim() !== '') {
    const email = input.customerEmail.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Please provide a valid email address, or leave it empty.');
    }
  }
  if (input.fulfilment === 'DELIVERY' && (!input.address || input.address.trim().length < 10 || input.address.trim().length > 500)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'A full delivery address is required for delivery orders (10–500 characters).');
  }
  if (input.note && input.note.length > 500) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Order notes must be 500 characters or fewer.');
  }
  return {
    customerName: name,
    customerPhone: phone,
    customerEmail: input.customerEmail?.trim() || null,
    fulfilment: input.fulfilment,
    address: input.address?.trim() || null,
    note: input.note?.trim() || null,
  };
}

export type PlacedOrder = {
  id: string;
  number: string;
  status: string;
  fulfilment: string;
  itemsTotal: number;
  itemCount: number;
};

/**
 * Place an order from a cart: transactional placement — re-validates every
 * line against the live published catalog, re-prices server-side, blocks on
 * unavailable lines, snapshots lines, mints the number, clears the cart.
 * The NEW_ORDER notification is the CALLER's job (after() in the route).
 */
export async function placeOrderFromCart(
  orgId: string,
  cartId: string,
  rawInput: PlaceOrderInput
): Promise<PlacedOrder> {
  const input = validatePlaceOrderInput(rawInput);

  // ---- load + re-validate the cart against the live catalog ----
  const rows = await db.shopCartItem.findMany({
    where: { cartId },
    orderBy: { createdAt: 'asc' },
    select: {
      quantity: true,
      product: {
        select: {
          id: true,
          name: true,
          retailPrice: true,
          isActive: true,
          trackStock: true,
          ecommerceSettings: { select: { published: true, slug: true, onlinePriceOverride: true } },
        },
      },
    },
  });
  if (rows.length === 0) throw new ApiError(400, 'CART_EMPTY', 'Your cart is empty.');

  const unavailable: string[] = [];
  const lines: { productId: string; name: string; slug: string; unitPrice: number; quantity: number; lineTotal: number }[] = [];

  const sums = await db.inventoryBalance.groupBy({
    by: ['productId'],
    where: { productId: { in: rows.map((r) => r.product.id) } },
    _sum: { quantity: true, reserved: true },
  });
  const stock = new Map(sums.map((s) => [s.productId, (s._sum.quantity ?? 0) - (s._sum.reserved ?? 0) > 0]));

  for (const r of rows) {
    const s = r.product.ecommerceSettings;
    const ok =
      s?.published === true &&
      !!s?.slug &&
      r.product.isActive &&
      (r.product.trackStock ? (stock.get(r.product.id) ?? false) : true);
    if (!ok) {
      unavailable.push(s?.slug ?? r.product.name);
      continue;
    }
    const unitPrice = s!.onlinePriceOverride ?? r.product.retailPrice;
    lines.push({
      productId: r.product.id,
      name: r.product.name,
      slug: s!.slug,
      unitPrice,
      quantity: r.quantity,
      lineTotal: unitPrice * r.quantity,
    });
  }

  if (lines.length === 0) {
    throw new ApiError(409, 'UNAVAILABLE_ITEMS', 'None of the items in your cart are currently available. Please remove unavailable items and try again.', { unavailable });
  }
  if (unavailable.length > 0) {
    throw new ApiError(409, 'UNAVAILABLE_ITEMS', 'Some items in your cart are no longer available. Please remove them and try again.', { unavailable });
  }

  const itemsTotal = lines.reduce((n, l) => n + l.lineTotal, 0);
  const itemCount = lines.reduce((n, l) => n + l.quantity, 0);

  // ---- transactional placement ----
  const order = await db.$transaction(async (tx) => {
    const [key, prefix] = CODE_PREFIX.shopOrder;
    const number = await nextCode(tx, orgId, key, prefix);
    const created = await tx.shopOrder.create({
      data: {
        orgId,
        number,
        status: 'PENDING',
        fulfilment: input.fulfilment,
        customerName: input.customerName,
        customerPhone: input.customerPhone,
        customerEmail: input.customerEmail,
        address: input.fulfilment === 'DELIVERY' ? input.address : null,
        note: input.note,
        itemsTotal,
        itemCount,
      },
      select: { id: true, number: true },
    });
    await tx.shopOrderItem.createMany({
      data: lines.map((l) => ({
        orderId: created.id,
        productId: l.productId,
        name: l.name,
        slug: l.slug,
        unitPrice: l.unitPrice,
        quantity: l.quantity,
        lineTotal: l.lineTotal,
      })),
    });
    await tx.shopOrderEvent.create({
      data: { orderId: created.id, fromStatus: null, toStatus: 'PENDING', note: 'Order placed from the online shop.' },
    });
    await tx.shopCartItem.deleteMany({ where: { cartId } });
    return created;
  });

  await audit({
    orgId,
    action: 'ecommerce.order.placed',
    entityType: 'ShopOrder',
    entityId: order.id,
    meta: { number: order.number, fulfilment: input.fulfilment, itemsTotal, itemCount },
  });

  return {
    id: order.id,
    number: order.number,
    status: 'PENDING',
    fulfilment: input.fulfilment,
    itemsTotal,
    itemCount,
  };
}

// ---------------------------------------------------------------------------
// Admin (route layer enforces permissions; helpers here do the data work)
// ---------------------------------------------------------------------------

export async function listShopOrders(
  orgId: string,
  opts: { status?: string; q?: string; page: number; pageSize: number }
) {
  const take = Math.min(100, Math.max(1, opts.pageSize));
  const page = Math.max(1, opts.page);
  const skip = (page - 1) * take;
  const q = opts.q?.trim();

  const where = {
    orgId,
    ...(opts.status && SHOP_ORDER_STATUSES.includes(opts.status as ShopOrderStatus)
      ? { status: opts.status }
      : {}),
    ...(q
      ? {
          OR: [
            { number: { contains: q, mode: 'insensitive' as const } },
            { customerName: { contains: q, mode: 'insensitive' as const } },
            { customerPhone: { contains: q } },
          ],
        }
      : {}),
  };

  const [rows, total] = await Promise.all([
    db.shopOrder.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take,
      skip,
      select: {
        id: true,
        number: true,
        status: true,
        fulfilment: true,
        customerName: true,
        customerPhone: true,
        itemsTotal: true,
        itemCount: true,
        createdAt: true,
      },
    }),
    db.shopOrder.count({ where }),
  ]);

  return {
    items: rows.map((r) => ({ ...r, fulfilment: r.fulfilment as ShopOrderFulfilment, status: r.status as ShopOrderStatus })),
    total,
    page,
    pageSize: take,
  };
}

export async function getShopOrder(orgId: string, id: string) {
  const order = await db.shopOrder.findFirst({
    where: { id, orgId },
    select: {
      id: true,
      number: true,
      status: true,
      fulfilment: true,
      customerName: true,
      customerPhone: true,
      customerEmail: true,
      address: true,
      note: true,
      itemsTotal: true,
      itemCount: true,
      cancelReason: true,
      createdAt: true,
      updatedAt: true,
      items: {
        orderBy: { name: 'asc' },
        select: { id: true, name: true, slug: true, unitPrice: true, quantity: true, lineTotal: true, productId: true },
      },
      events: {
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          fromStatus: true,
          toStatus: true,
          note: true,
          createdAt: true,
          user: { select: { name: true } },
        },
      },
    },
  });
  if (!order) throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');
  return order;
}

/** Staff status transition with the state machine, timeline + audit. */
export async function transitionShopOrder(
  orgId: string,
  userId: string | null,
  id: string,
  toStatusRaw: string,
  note: string | null,
  cancelReason: string | null
) {
  if (!SHOP_ORDER_STATUSES.includes(toStatusRaw as ShopOrderStatus)) {
    throw new ApiError(400, 'INVALID_STATUS', `Unknown status. Allowed: ${SHOP_ORDER_STATUSES.join(', ')}.`);
  }
  const toStatus = toStatusRaw as ShopOrderStatus;

  const order = await db.shopOrder.findFirst({
    where: { id, orgId },
    select: { id: true, number: true, status: true },
  });
  if (!order) throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');

  const from = order.status as ShopOrderStatus;
  if (from === toStatus) throw new ApiError(400, 'NO_CHANGE', `The order is already ${toStatus}.`);
  if (!TRANSITIONS[from].includes(toStatus)) {
    throw new ApiError(400, 'INVALID_TRANSITION', `An order cannot move from ${from} to ${toStatus}.`);
  }
  if (toStatus === 'CANCELLED') {
    const reason = cancelReason?.trim() ?? '';
    if (reason.length < 3 || reason.length > 300) {
      throw new ApiError(400, 'CANCEL_REASON_REQUIRED', 'A cancellation reason (3–300 characters) is required — the customer may ask why.');
    }
    await db.$transaction([
      db.shopOrder.update({ where: { id }, data: { status: toStatus, cancelReason: reason } }),
      db.shopOrderEvent.create({
        data: { orderId: id, fromStatus: from, toStatus, note: reason, actorId: userId },
      }),
    ]);
  } else {
    const cleanNote = note?.trim() ? note.trim().slice(0, 300) : null;
    await db.$transaction([
      db.shopOrder.update({ where: { id }, data: { status: toStatus } }),
      db.shopOrderEvent.create({
        data: { orderId: id, fromStatus: from, toStatus, note: cleanNote, actorId: userId },
      }),
    ]);
  }

  await audit({
    orgId,
    userId: userId ?? undefined,
    action: 'ecommerce.order.status',
    entityType: 'ShopOrder',
    entityId: id,
    meta: { number: order.number, from, to: toStatus, cancelReason: cancelReason?.trim() || undefined },
  });

  return getShopOrder(orgId, id);
}
