// Repent Enterprise — storefront customer IN-APP notifications (Task 60,
// owner request: "Add in app notification support in online shop. Make
// support for links opening in notifications."). Developed and Powered by
// KINGSTECH PLC.
//
// DESIGN
//   - The customer's own bell, mirroring the staff Notification pattern but
//     scoped to the storefront account (ShopNotification rows, shop_session
//     cookie — a staff row is NEVER visible here and vice versa).
//   - Every row is born from a REAL business event — order lifecycle steps,
//     return decisions, review moderation — with the SAME honest copy the
//     customer SMS uses (one source of truth per fact, zero drift on the
//     payable total: shopOrderTotal drives both). No marketing spam ever
//     lands here (that stays behind the explicit MARKETING consent ledger).
//   - LINKS OPEN: each row carries a shop-relative link ('account/o/…',
//     'p/…') WITHOUT the /shop segment; every surface renders it through the
//     request's prefix so it works on the clean shop host AND the /shop-
//     segmented POS host. Clicking a row marks it read and navigates.
//   - Guest orders produce no rows (customerId null) — guests already have
//     their channel in the owner-managed order SMS.
//   - NEVER-THROW + exactly-once by construction: every helper fires only
//     AFTER the business transition has committed (the state machines
//     guarantee each step happens at most once), and a notification failure
//     can never break the business flow.
import { db } from '@/lib/db';
import { shopOrderTotal } from '@/lib/ecommerce/payments';

export const SHOP_NOTIFICATION_PAGE_SIZE = 20;

export type ShopNotificationItem = {
  id: string;
  event: string;
  type: string;
  title: string;
  body: string;
  link: string | null;
  isRead: boolean;
  createdAt: Date;
};

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/** Create one in-app notification for a storefront account. Never throws. */
export async function notifyShopCustomer(opts: {
  orgId: string;
  customerId: string;
  event: string;
  type?: 'INFO' | 'SUCCESS' | 'WARNING';
  title: string;
  body: string;
  link?: string | null;
}): Promise<void> {
  try {
    await db.shopNotification.create({
      data: {
        orgId: opts.orgId,
        customerId: opts.customerId,
        event: opts.event,
        type: opts.type ?? 'INFO',
        title: opts.title.slice(0, 160),
        body: opts.body.slice(0, 1000),
        link: opts.link ?? null,
      },
    });
  } catch (err: any) {
    // Absolute safety net: the customer's bell must never break the flow.
    console.error(`[shop-notify] ${opts.event} failed:`, err?.message ?? err);
  }
}

/**
 * Order-lifecycle in-app notification. Loads its own order data (the
 * account link, number, totals); safe to call from ANY committed-transition
 * context; silently no-ops for guest orders.
 */
export async function notifyShopOrderCustomer(
  orgId: string,
  orderId: string,
  kind: 'PLACED' | 'CONFIRMED' | 'READY' | 'COMPLETED' | 'CANCELLED'
): Promise<void> {
  try {
    const order = await db.shopOrder.findUnique({
      where: { id: orderId },
      select: {
        number: true,
        customerId: true,
        fulfilment: true,
        itemsTotal: true,
        deliveryFee: true,
        discountAmount: true,
        promotionDiscount: true,
        deliveryZoneName: true,
        cancelReason: true,
        branch: { select: { name: true } },
      },
    });
    if (!order?.customerId) return; // guest order — SMS/email is their channel

    const org = await db.organization.findUnique({
      where: { id: orgId },
      select: { name: true, currencySymbol: true },
    });
    const symbol = org?.currencySymbol || 'GH₵';
    const payable = shopOrderTotal(order);
    const money = `${symbol} ${(payable / 100).toFixed(2)}`;
    const n = order.number;
    const link = `account/o/${n}`;
    const isDelivery = order.fulfilment === 'DELIVERY';
    const branch = order.branch?.name ?? null;

    switch (kind) {
      case 'PLACED':
        await notifyShopCustomer({
          orgId,
          customerId: order.customerId,
          event: 'PLACED',
          type: 'INFO',
          title: `Order ${n} received`,
          body: `We received your order — ${money}. We will call you shortly to confirm. You can follow it any time from this notification.`,
          link,
        });
        break;
      case 'CONFIRMED':
        await notifyShopCustomer({
          orgId,
          customerId: order.customerId,
          event: 'CONFIRMED',
          type: 'SUCCESS',
          title: `Order ${n} confirmed`,
          body: isDelivery
            ? `Your order (${money}) is confirmed for delivery${order.deliveryZoneName ? ` to ${order.deliveryZoneName}` : ''}. We will call you to arrange delivery to your address.`
            : `Your order (${money}) is confirmed${branch ? ` — collect at ${branch}` : ''}. We will call you to arrange pickup.`,
          link,
        });
        break;
      case 'READY':
        await notifyShopCustomer({
          orgId,
          customerId: order.customerId,
          event: 'READY',
          type: 'SUCCESS',
          title: `Order ${n} ${isDelivery ? 'out for delivery' : 'ready for pickup'}`,
          body: isDelivery
            ? `Your order is out for delivery. Please keep your phone within reach.`
            : `Your order is ready${branch ? ` at ${branch}` : ''}. See you soon!`,
          link,
        });
        break;
      case 'COMPLETED':
        await notifyShopCustomer({
          orgId,
          customerId: order.customerId,
          event: 'COMPLETED',
          type: 'SUCCESS',
          title: `Order ${n} completed`,
          body: `Thank you for shopping with us! Your order is complete — keep this notification as your reference.`,
          link,
        });
        break;
      case 'CANCELLED':
        await notifyShopCustomer({
          orgId,
          customerId: order.customerId,
          event: 'CANCELLED',
          type: 'WARNING',
          title: `Order ${n} was cancelled`,
          body: `Your order was cancelled${order.cancelReason ? ` (${order.cancelReason.slice(0, 200)})` : ''}. Contact us if you have questions — we are happy to help.`,
          link,
        });
        break;
    }
  } catch (err: any) {
    console.error(`[shop-notify] order ${kind} failed:`, err?.message ?? err);
  }
}

/**
 * Return-decision in-app notification — the same note the staff wrote for
 * the customer, delivered into their bell the moment it is saved.
 */
export async function notifyReturnDecision(
  orgId: string,
  customerId: string,
  orderNumber: string,
  decided: 'RESOLVED' | 'REJECTED',
  staffNote: string
): Promise<void> {
  await notifyShopCustomer({
    orgId,
    customerId,
    event: decided === 'RESOLVED' ? 'RETURN_RESOLVED' : 'RETURN_REJECTED',
    type: decided === 'RESOLVED' ? 'SUCCESS' : 'WARNING',
    title: `Return on order ${orderNumber} ${decided === 'RESOLVED' ? 'resolved' : 'declined'}`,
    body:
      decided === 'RESOLVED'
        ? `Your return request on order ${orderNumber} has been resolved. Staff note: ${staffNote.slice(0, 400)}`
        : `Your return request on order ${orderNumber} was declined. Staff note: ${staffNote.slice(0, 400)}`,
    link: `account/o/${orderNumber}`,
  });
}

/**
 * Review-moderation in-app notification — the author learns their review
 * was approved (it is now public on the product page) or not.
 */
export async function notifyReviewDecision(
  orgId: string,
  customerId: string | null,
  productName: string,
  productSlug: string | null,
  decided: 'APPROVED' | 'REJECTED'
): Promise<void> {
  if (!customerId) return; // anonymous authorship does not exist for reviews — defensive
  await notifyShopCustomer({
    orgId,
    customerId,
    event: decided === 'APPROVED' ? 'REVIEW_APPROVED' : 'REVIEW_REJECTED',
    type: decided === 'APPROVED' ? 'SUCCESS' : 'WARNING',
    title: decided === 'APPROVED' ? `Your review of ${productName} is live` : `Your review of ${productName} was not approved`,
    body:
      decided === 'APPROVED'
        ? `Thank you! Your review of ${productName} has been approved and is now published on the product page.`
        : `Your review of ${productName} was not approved for publication. You are welcome to write another one — tell us what you liked or what we can do better.`,
    link: productSlug ? `p/${productSlug}` : null,
  });
}

// ---------------------------------------------------------------------------
// Reads (session-scoped — every caller passes the cookie's own customer id)
// ---------------------------------------------------------------------------

export async function shopCustomerUnreadCount(orgId: string, customerId: string): Promise<number> {
  try {
    return await db.shopNotification.count({ where: { orgId, customerId, isRead: false } });
  } catch {
    return 0;
  }
}

export async function listShopCustomerNotifications(
  orgId: string,
  customerId: string,
  page: number,
  pageSize: number
): Promise<{ items: ShopNotificationItem[]; total: number; unreadCount: number }> {
  const take = Math.min(Math.max(1, pageSize), 50);
  const skip = (Math.max(1, page) - 1) * take;
  const where = { orgId, customerId };
  const [items, total, unreadCount] = await Promise.all([
    db.shopNotification.findMany({ where, orderBy: { createdAt: 'desc' }, take, skip }),
    db.shopNotification.count({ where }),
    db.shopNotification.count({ where: { ...where, isRead: false } }),
  ]);
  return { items, total, unreadCount };
}

export async function markShopNotificationsRead(
  orgId: string,
  customerId: string,
  opts: { ids?: string[]; all?: boolean }
): Promise<number> {
  const where = {
    orgId,
    customerId,
    isRead: false,
    ...(opts.all ? {} : { id: { in: (opts.ids ?? []).slice(0, 200) } }),
  };
  const result = await db.shopNotification.updateMany({
    where,
    data: { isRead: true, readAt: new Date() },
  });
  return result.count;
}
