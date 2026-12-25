// Repent Enterprise — online order service (e-commerce Stage 3 → 4).
// Developed and Powered by KINGSTECH PLC.
//
// Stage 3 delivered ORDER-INTENT: placement re-validated + re-priced +
// snapshotted, staff worked the queue, but nothing was held. Stage 4 upgrades
// it to a RESERVED, COD CHECKOUT — what this stage guarantees honestly:
//   - Prices/totals are ALWAYS server-computed at placement (integer pesewas)
//     and SNAPSHOTTED onto the order lines — later price changes or product
//     deletion never rewrite a placed order's history.
//   - Tracked-stock lines RESERVE real stock at placement (atomic
//     compare-and-set on InventoryBalance.reserved — concurrent placements
//     can never oversell). PICKUP reserves at the chosen branch; DELIVERY at
//     the branch holding the most available. Untracked products never reserve.
//   - PENDING orders auto-expire after SHOP_RESERVATION_HOURS (default 48h) —
//     stock is released with a timeline event, so nothing is held hostage.
//   - CANCELLED releases reservations; COMPLETED converts them into real SALE
//     stock movements (the same ledger POS writes, refType 'ShopOrder') and
//     records COD settlement (paymentStatus PAID — the staff action asserts
//     cash was collected at handover).
//   - Staff transitions follow a strict state machine; every transition is
//     timeline-evented and audit-logged. Cancellation requires a reason.
//   - Stage 6 — DELIVERY ZONES & RATES: when the org has ACTIVE zones a
//     DELIVERY order must choose one; the SERVER re-validates the zone and
//     SNAPSHOTS its rate (name + fee, integer pesewas) onto the order.
//     itemsTotal stays the pure line sum — the customer pays itemsTotal +
//     deliveryFee (see shopOrderTotal in payments.ts). No zones configured
//     => the honest pre-Stage-6 contract stays (fee quoted on the call).
//   - Stage 7 — COUPONS: an optional code is validated against the ITEMS
//     total and its discount SNAPSHOTTED (code + amount, integer pesewas);
//     the authoritative claim is an atomic compare-and-set on the coupon's
//     redeemedCount INSIDE the placement transaction, so concurrent orders
//     can never over-redeem a capped code.
import { db } from '@/lib/db';
import { ApiError, audit } from '@/lib/api';
import { nextCode, nextShopOrderNumber, CODE_PREFIX } from '@/lib/numbering';
import { Prisma } from '@prisma/client';
import { applyStockMovement, allocateBatchesFEFO } from '@/lib/inventory';
import { paystackConfigured } from '@/lib/paystack';
import { ensureIntegrationCredentials } from '@/lib/integrations-config';
import { mintPaymentToken } from '@/lib/ecommerce/payments';
import { sendOrderSmsByOrderId, type CustomerSmsEvent } from '@/lib/ecommerce/order-sms';
import { notifyShopOrderCustomer } from '@/lib/ecommerce/customer-notifications';
import { claimCouponRedemption, validateCouponForOrder } from '@/lib/ecommerce/coupons';
import { voidParcelsForOrder } from '@/lib/ecommerce/parcels';
import { flashPriceMap } from '@/lib/ecommerce/catalog';
import { applicablePromotions, loadStorewidePromotionEngine, parsePromotionsApplied, promotionLineDiscount } from '@/lib/ecommerce/promotions';
import { bundleCartSlug, evaluateBundleLine } from '@/lib/ecommerce/bundles';

export const SHOP_ORDER_STATUSES = ['PENDING', 'CONFIRMED', 'READY', 'COMPLETED', 'CANCELLED'] as const;
export type ShopOrderStatus = (typeof SHOP_ORDER_STATUSES)[number];

export const SHOP_ORDER_FULFILMENT = ['PICKUP', 'DELIVERY'] as const;
export type ShopOrderFulfilment = (typeof SHOP_ORDER_FULFILMENT)[number];

/** PENDING orders older than this (hours) auto-expire and release stock. */
export function reservationTtlHours(): number {
  const raw = process.env.SHOP_RESERVATION_HOURS;
  if (!raw || raw.trim() === '') return 48;
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n > 0 && n <= 24 * 30 ? n : 48;
}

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
  deliveryFee: number;
  deliveryZoneName: string | null;
  couponCode: string | null;
  discountAmount: number;
  // Task 57 — storewide promotion savings (snapshotted at placement):
  promotionDiscount: number;
  promotions: { name: string; line: string; discount: number }[];
  branchName: string | null;
  paymentMethod: 'COD' | 'PAYSTACK';
  /** RAW payment token (PAYSTACK only) — returned ONCE for the thank-you URL (?pt=); only its sha256 is stored. */
  paymentToken: string | null;
};

// ---------------------------------------------------------------------------
// Reservations — atomic compare-and-set on InventoryBalance.reserved
// ---------------------------------------------------------------------------

type BalanceRow = {
  id: string;
  locationId: string;
  quantity: number;
  reserved: number;
  branchId: string;
};

/**
 * Reserve `need` units of one product against a branch's active locations,
 * largest-available slice first. Every increment is an atomic compare-and-set
 * (`reserved = reserved + take WHERE quantity - reserved >= take`) so two
 * concurrent placements can never over-reserve. Returns allocation slices
 * (balanceId + locationId + qty). Throws when the branch cannot cover `need`.
 */
async function reserveProductAtBranch(
  tx: Prisma.TransactionClient,
  productId: string,
  branchId: string,
  need: number
): Promise<{ locationId: string; balanceId: string; quantity: number }[]> {
  const balances: BalanceRow[] = await tx.inventoryBalance.findMany({
    where: {
      productId,
      variantId: null,
      location: { isActive: true, branchId },
    },
    select: { id: true, locationId: true, quantity: true, reserved: true, location: { select: { branchId: true } } },
  }).then((rows) =>
    rows.map((r) => ({ id: r.id, locationId: r.locationId, quantity: r.quantity, reserved: r.reserved, branchId: r.location.branchId! }))
  );

  // Retry loop: a lost CAS race re-reads the shrunk row and takes less.
  const remaining = new Map<string, number>(); // balanceId -> available (optimistic)
  for (const b of balances) remaining.set(b.id, b.quantity - b.reserved);
  const order = [...balances].sort((a, b) => (remaining.get(b.id) ?? 0) - (remaining.get(a.id) ?? 0));

  const allocations: { locationId: string; balanceId: string; quantity: number }[] = [];
  for (const b of order) {
    let take = Math.min(need, remaining.get(b.id) ?? 0);
    while (take > 0) {
      const affected = await tx.$executeRaw`
        UPDATE "InventoryBalance" SET "reserved" = "reserved" + ${take}
        WHERE "id" = ${b.id} AND ("quantity" - "reserved") >= ${take}`;
      if (affected === 1) {
        allocations.push({ locationId: b.locationId, balanceId: b.id, quantity: take });
        need -= take;
        remaining.set(b.id, (remaining.get(b.id) ?? 0) - take);
        break;
      }
      // Race lost — re-read this row's real availability and retry smaller.
      const fresh = await tx.inventoryBalance.findUnique({
        where: { id: b.id },
        select: { quantity: true, reserved: true },
      });
      const avail = fresh ? fresh.quantity - fresh.reserved : 0;
      remaining.set(b.id, avail);
      take = Math.min(need, avail);
    }
    if (need === 0) break;
  }
  if (need > 0) throw new ApiError(400, 'INSUFFICIENT_STOCK', 'Some items are no longer available in sufficient quantity.');
  return allocations;
}

/** Guarded decrement (release) keyed by (product, variant-null, location):
 *  never drives reserved below zero, and a balance row deleted mid-flight
 *  (product/location removed while the order held stock) simply matches 0 rows. */
async function releaseBalance(
  tx: Prisma.TransactionClient,
  productId: string,
  locationId: string,
  qty: number
): Promise<void> {
  await tx.$executeRaw`
    UPDATE "InventoryBalance" SET "reserved" = "reserved" - ${qty}
    WHERE "productId" = ${productId} AND "variantId" IS NULL
      AND "locationId" = ${locationId} AND "reserved" >= ${qty}`;
}

/** Release every held slice of an order (cancel / auto-expiry). Rows die with the hold. */
export async function releaseReservations(tx: Prisma.TransactionClient, orderId: string): Promise<void> {
  const rows = await tx.shopReservation.findMany({
    where: { orderId },
    select: { productId: true, locationId: true, quantity: true },
  });
  for (const r of rows) {
    if (!r.productId) continue;
    await releaseBalance(tx, r.productId, r.locationId, r.quantity);
  }
  await tx.shopReservation.deleteMany({ where: { orderId } });
}

/**
 * Convert an order's held slices into real SALE stock movements (COMPLETED):
 * the reserved hold is lifted and the quantity leaves the shelf through the
 * SAME ledger POS sales write to (FEFO batches first, then untracked stock,
 * refType 'ShopOrder'). Mirrors the POS checkout deduction discipline.
 */
async function consumeReservations(
  tx: Prisma.TransactionClient,
  order: { id: string; number: string },
  orgId: string,
  userId: string | null
): Promise<void> {
  const rows = await tx.shopReservation.findMany({
    where: { orderId: order.id },
    select: { productId: true, locationId: true, quantity: true, product: { select: { trackBatches: true } } },
  });
  for (const r of rows) {
    // Product deleted mid-flight: its balance rows died with it — nothing to
    // move. (productId and product null together — SetNull keeps them in sync.)
    if (!r.productId || !r.product) continue;
    // Lift the hold first (the stock converts from reserved to sold).
    await releaseBalance(tx, r.productId, r.locationId, r.quantity);
    let remaining = r.quantity;
    if (r.product.trackBatches) {
      const allocs = await allocateBatchesFEFO(tx, r.productId, r.locationId, remaining);
      for (const a of allocs) {
        if (remaining <= 0) break;
        const take = Math.min(a.qty, remaining);
        await applyStockMovement(tx, {
          orgId,
          productId: r.productId,
          locationId: r.locationId,
          batchId: a.batchId,
          type: 'SALE',
          quantity: -take,
          refType: 'ShopOrder',
          refId: order.id,
          userId,
        });
        remaining -= take;
      }
    }
    if (remaining > 0) {
      await applyStockMovement(tx, {
        orgId,
        productId: r.productId,
        locationId: r.locationId,
        type: 'SALE',
        quantity: -remaining,
        refType: 'ShopOrder',
        refId: order.id,
        userId,
      });
    }
  }
  await tx.shopReservation.deleteMany({ where: { orderId: order.id } });
}

/**
 * Opportunistic expiry sweep: PENDING orders older than the reservation TTL
 * are auto-cancelled (with a timeline event) and their stock released. Runs
 * bounded (15 per sweep) on the public placement path and the admin queue —
 * no cron; the [orgId, status, createdAt] index keeps it cheap.
 */
export async function expirePendingShopOrders(orgId: string): Promise<number> {
  const cutoff = new Date(Date.now() - reservationTtlHours() * 3600_000);
  const stale = await db.shopOrder.findMany({
    where: { orgId, status: 'PENDING', createdAt: { lt: cutoff } },
    select: { id: true, number: true },
    take: 15,
    orderBy: { createdAt: 'asc' },
  });
  let expired = 0;
  for (const s of stale) {
    const reason = `Reservation expired — order ${s.number} was not confirmed within ${reservationTtlHours()} hours. Stock released automatically.`;
    const ok = await db.$transaction(async (tx) => {
      const claimed = await tx.shopOrder.updateMany({
        where: { id: s.id, status: 'PENDING' }, // re-check: a staff action may have raced
        data: { status: 'CANCELLED', cancelReason: reason },
      });
      if (claimed.count !== 1) return false;
      await releaseReservations(tx, s.id);
      await tx.shopOrderEvent.create({
        data: { orderId: s.id, fromStatus: 'PENDING', toStatus: 'CANCELLED', note: reason },
      });
      return true;
    });
    if (ok) {
      expired += 1;
      await audit({
        orgId,
        action: 'ecommerce.order.auto_expired',
        entityType: 'ShopOrder',
        entityId: s.id,
        meta: { number: s.number },
      });
      // Task 48: the customer must learn their reservation lapsed — same
      // CANCELLED lifecycle SMS as a staff cancellation (admin-managed).
      await sendOrderSmsByOrderId(orgId, s.id, 'CANCELLED');
      // Task 60 — the same moment lands in the customer's in-app bell.
      await notifyShopOrderCustomer(orgId, s.id, 'CANCELLED');
    }
  }
  return expired;
}

/**
 * Place an order from a cart: transactional placement — re-validates every
 * line against the live published catalog, re-prices server-side, blocks on
 * unavailable lines, reserves real stock, snapshots lines, mints the number,
 * clears the cart. The NEW_ORDER notification is the CALLER's job (after()).
 */
export async function placeOrderFromCart(
  orgId: string,
  cartId: string,
  rawInput: PlaceOrderInput,
  opts: { customerId?: string | null; branchId?: string | null; zoneId?: string | null; couponCode?: string | null; paymentMethod?: 'COD' | 'PAYSTACK' } = {}
): Promise<PlacedOrder> {
  const input = validatePlaceOrderInput(rawInput);

  // Stage 5: PAYSTACK placement requires the gateway to be configured — the
  // honest refusal keeps the form (which hides the option) from being the
  // only line of defense.
  const paymentMethod: 'COD' | 'PAYSTACK' = opts.paymentMethod === 'PAYSTACK' ? 'PAYSTACK' : 'COD';
  if (paymentMethod === 'PAYSTACK') {
    // Task 74: placement runs on a PUBLIC route (no authenticated route()
    // wrapper — which is what injects dashboard-stored gateway credentials
    // into process.env). Load the merged view BEFORE the gate: without it a
    // cold public-only instance refused online placement with 503 even
    // though the admin had configured the gateway in the Integrations hub.
    await ensureIntegrationCredentials(orgId);
    if (!paystackConfigured()) {
      throw new ApiError(503, 'PAYSTACK_NOT_CONFIGURED', 'Online payment is not available right now. Please choose pay on collection or delivery.');
    }
  }
  const payment = paymentMethod === 'PAYSTACK' ? mintPaymentToken() : null;

  // PICKUP requires a real, active branch of THIS org (the pickup shop).
  let branch: { id: string; name: string } | null = null;
  if (input.fulfilment === 'PICKUP') {
    const branchId = (opts.branchId ?? '').trim();
    if (!branchId) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Please choose the shop you will collect your order from.');
    }
    branch = await db.branch.findFirst({ where: { id: branchId, orgId, isActive: true }, select: { id: true, name: true } });
    if (!branch) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'That pickup shop is not available — please choose another.');
    }
  }

  // Stage 6 — DELIVERY ZONES & RATES. With active zones configured a
  // DELIVERY order must choose one; the SERVER's zone rate is snapshotted
  // (name + fee — never a browser amount, exactly like line prices). With
  // no active zones the pre-Stage-6 honest contract stays: fee quoted on
  // the confirmation call.
  let zone: { id: string; name: string; fee: number } | null = null;
  if (input.fulfilment === 'DELIVERY') {
    const zoneId = (opts.zoneId ?? '').trim();
    if (zoneId) {
      const found = await db.deliveryZone.findFirst({
        where: { id: zoneId, orgId, active: true },
        select: { id: true, name: true, fee: true },
      });
      if (!found) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'That delivery area is not available right now — please choose another.');
      }
      zone = found;
    } else {
      const anyActive = await db.deliveryZone.findFirst({ where: { orgId, active: true }, select: { id: true } });
      if (anyActive) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Please choose your delivery area so we can add the right delivery fee.');
      }
    }
  }

  // ---- load + re-validate the cart against the live catalog ----
  // Task 56 — rows are now a union: product lines (productId) and bundle
  // lines (bundleId + components). ONE batched stock read covers both kinds.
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
          categoryId: true, // Task 57 — promotion scope matching (subtree-aware)
          ecommerceSettings: { select: { published: true, slug: true, onlinePriceOverride: true } },
        },
      },
      bundle: {
        select: {
          id: true,
          name: true,
          price: true,
          imageUrl: true,
          published: true,
          isActive: true,
          slug: true,
          hasOwnStock: true,
          components: {
            select: {
              qty: true,
              product: {
                select: {
                  id: true,
                  name: true,
                  isActive: true,
                  trackStock: true,
                  ecommerceSettings: { select: { published: true, slug: true, onlinePriceOverride: true } },
                },
              },
            },
          },
        },
      },
    },
  });
  if (rows.length === 0) throw new ApiError(400, 'CART_EMPTY', 'Your cart is empty.');

  const unavailable: string[] = [];
  const lines: {
    kind: 'product' | 'bundle';
    productId: string | null;
    bundleId: string | null;
    name: string;
    slug: string;
    unitPrice: number;
    quantity: number;
    lineTotal: number;
    trackStock?: boolean; // product lines
    categoryId?: string | null; // Task 57 — promotion scope matching
    flashed?: boolean; // Task 57 — flash-priced lines are excluded from promotions
    components?: { id: string; name: string; qty: number; trackStock: boolean }[]; // bundle lines
  }[] = [];

  // One batched stock read for BOTH kinds: cart products + bundle components.
  const allProductIds = [
    ...rows.filter((r) => r.product).map((r) => r.product!.id),
    ...rows.filter((r) => r.bundle).flatMap((r) => r.bundle!.components.map((c) => c.product.id)),
  ];
  const sums = await db.inventoryBalance.groupBy({
    by: ['productId'],
    where: { productId: { in: allProductIds } },
    _sum: { quantity: true, reserved: true },
  });
  const stock = new Map(sums.map((s) => [s.productId, (s._sum.quantity ?? 0) - (s._sum.reserved ?? 0) > 0]));
  const flash = await flashPriceMap(orgId, rows.filter((r) => r.product).map((r) => r.product!.id));

  for (const r of rows) {
    if (r.bundle) {
      // Task 56 — bundle line: every component must still be published+active
      // and (for tracked stock) hold inventory; the bundle's own price wins.
      const ev = evaluateBundleLine(r.bundle, stock);
      if (!ev || !ev.inStock) {
        unavailable.push(r.bundle.slug ? bundleCartSlug(r.bundle.slug) : r.bundle.name);
        continue;
      }
      lines.push({
        kind: 'bundle',
        productId: null,
        bundleId: r.bundle.id,
        name: r.bundle.name,
        slug: bundleCartSlug(ev.slug),
        unitPrice: ev.unitPrice,
        quantity: r.quantity,
        lineTotal: ev.unitPrice * r.quantity,
        components: r.bundle.components.map((c) => ({ id: c.product.id, name: c.product.name, qty: c.qty, trackStock: c.product.trackStock })),
      });
      continue;
    }
    const p = r.product;
    if (!p) continue; // defensive: every row is exactly one of the two kinds
    const s = p.ecommerceSettings;
    const ok =
      s?.published === true &&
      !!s?.slug &&
      p.isActive &&
      (p.trackStock ? (stock.get(p.id) ?? false) : true);
    if (!ok) {
      unavailable.push(s?.slug ?? p.name);
      continue;
    }
    // Task 56 — flash-aware re-pricing: a LIVE sale price that genuinely
    // beats the regular effective price is what the customer pays.
    const regular = s!.onlinePriceOverride ?? p.retailPrice;
    const f = flash.get(p.id);
    const flashed = !!(f && f.salePrice < regular);
    const unitPrice = flashed ? f!.salePrice : regular;
    lines.push({
      kind: 'product',
      productId: p.id,
      bundleId: null,
      name: p.name,
      slug: s!.slug,
      unitPrice,
      quantity: r.quantity,
      lineTotal: unitPrice * r.quantity,
      trackStock: p.trackStock,
      categoryId: p.categoryId, // Task 57 — promotion scope
      flashed, // Task 57 — flashed lines are excluded from promotions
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

  // Task 57 — PRODUCTS PROMOTIONS: the owner's storewide promotions apply at
  // ONLINE checkout with the SAME best-promo-per-line math POS uses (minQty
  // honored, CATEGORY scope subtree-aware). Flash-priced lines are excluded
  // (the flash price already carries the discount — no stacking); bundle
  // lines are excluded (bundles are already deals). The result is
  // SNAPSHOTTED on the order (promotionDiscount + promotionsApplied JSON)
  // exactly like line prices, zone rates and coupon discounts — later promo
  // edits/deletes never rewrite a placed order's history.
  const promoEngine = await loadStorewidePromotionEngine(orgId);
  const appliedPromotions: { name: string; line: string; discount: number }[] = [];
  if (promoEngine.promos.length > 0) {
    for (const l of lines) {
      if (l.kind !== 'product' || l.flashed || !l.productId) continue;
      const applicable = applicablePromotions(promoEngine, { id: l.productId, categoryId: l.categoryId });
      if (applicable.length === 0) continue;
      const best = promotionLineDiscount(applicable, l.quantity, l.unitPrice);
      if (best && best.discount > 0) {
        appliedPromotions.push({ name: best.name, line: l.name, discount: best.discount });
      }
    }
  }
  // Defensive clamp: promo savings can never exceed the items they sit on.
  const promotionDiscount = Math.min(
    itemsTotal,
    appliedPromotions.reduce((n, p) => n + p.discount, 0)
  );

  // Stage 7 — COUPONS. The optional code is validated against the freshly
  // computed ITEMS total here (fast, honest fail before the transaction);
  // the authoritative claim — an atomic CAS on redeemedCount — happens INSIDE
  // the placement transaction, so a code that dies between checkout preview
  // and placement honestly refuses the whole placement.
  const couponInput = (opts.couponCode ?? '').trim();
  let couponPreview: { code: string; discount: number } | null = null;
  if (couponInput !== '') {
    const preview = await validateCouponForOrder(orgId, couponInput, itemsTotal);
    couponPreview = { code: preview.coupon.code, discount: preview.discount };
  }

  // Active branches of this org (for DELIVERY's best-branch allocation).
  const activeBranches = await db.branch.findMany({
    where: { orgId, isActive: true },
    select: { id: true, name: true },
  });
  if (activeBranches.length === 0) {
    throw new ApiError(400, 'NO_BRANCH', 'No pickup or fulfilment location is available right now — please call us to order.');
  }

  // ---- transactional placement + reservation ----
  const order = await db.$transaction(async (tx) => {
    // Task 48: merchant-unique number {ORGCODE}-ORD{seq}-{year} (e.g. REP-ORD000013-2026).
    const number = await nextShopOrderNumber(tx, orgId);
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
        customerId: opts.customerId ?? null,
        branchId: branch?.id ?? null,
        deliveryZoneId: zone?.id ?? null,
        deliveryZoneName: zone?.name ?? null,
        deliveryFee: zone?.fee ?? 0,
        couponCode: couponPreview?.code ?? null,
        discountAmount: couponPreview?.discount ?? 0,
        promotionDiscount, // Task 57 — snapshotted storewide promo savings
        promotionsApplied: appliedPromotions.length > 0 ? JSON.stringify(appliedPromotions) : null,
        paymentMethod,
        paymentStatus: 'UNPAID',
        paymentToken: payment?.tokenHash ?? null,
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

    // Stage 7 — the authoritative coupon claim: re-validates inside the
    // transaction, atomically advances redeemedCount (CAS on the usage cap)
    // and writes the one-per-order redemption row. Any honest refusal rolls
    // the whole placement back (order + items + reservations below).
    if (couponPreview) {
      await claimCouponRedemption(tx, orgId, couponInput, itemsTotal, {
        id: created.id,
        number: created.number,
        customerId: opts.customerId ?? null,
      });
    }

    // Reserve real stock for tracked lines. PICKUP: the chosen branch.
    // DELIVERY: per product, the active branch holding the most available —
    // orders may span branches; staff already have the transfer tooling.
    // Task 56 — bundle lines reserve EACH tracked component at line quantity ×
    // component quantity (a bundle sale depletes component stock, exactly
    // like POS); the failed-item label names the pair honestly.
    const failed: string[] = [];
    const reserveAt = async (productId: string, qty: number, label: string) => {
      let branchIdForLine: string | null = branch?.id ?? null;
      if (!branchIdForLine) {
        const best = await tx.inventoryBalance.findMany({
          where: { productId, variantId: null, location: { isActive: true, branchId: { not: null } } },
          select: { id: true, quantity: true, reserved: true, location: { select: { branchId: true } } },
        });
        const perBranch = new Map<string, number>();
        for (const b of best) {
          const bid = b.location.branchId!;
          perBranch.set(bid, (perBranch.get(bid) ?? 0) + Math.max(0, b.quantity - b.reserved));
        }
        branchIdForLine = [...perBranch.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
        if (!branchIdForLine || (perBranch.get(branchIdForLine) ?? 0) < qty) {
          failed.push(label);
          return;
        }
      }
      try {
        const allocations = await reserveProductAtBranch(tx, productId, branchIdForLine, qty);
        for (const a of allocations) {
          await tx.shopReservation.create({
            data: { orderId: created.id, productId, locationId: a.locationId, quantity: a.quantity },
          });
        }
      } catch {
        failed.push(label);
      }
    };
    for (const line of lines) {
      if (line.kind === 'product') {
        if (line.productId && line.trackStock) await reserveAt(line.productId, line.quantity, line.name);
      } else {
        for (const c of line.components ?? []) {
          if (c.trackStock) await reserveAt(c.id, line.quantity * c.qty, `${line.name} (${c.name})`);
        }
      }
    }
    if (failed.length > 0) {
      // Unique honest error naming the items (never quantities) — the whole
      // transaction (order + items + reservations) rolls back.
      throw new ApiError(
        400,
        'INSUFFICIENT_STOCK_AT_BRANCH',
        input.fulfilment === 'PICKUP'
          ? `Not enough stock at ${branch?.name ?? 'that shop'} for: ${failed.join(', ')}. Please choose another shop or arrange delivery.`
          : `Some items are not available for immediate fulfilment right now: ${failed.join(', ')}. Please try again later or call us.`,
        { items: failed }
      );
    }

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
    meta: {
      number: order.number,
      fulfilment: input.fulfilment,
      itemsTotal,
      itemCount,
      customerId: opts.customerId ?? undefined,
      branchId: branch?.id ?? undefined,
      deliveryZone: zone?.name ?? undefined,
      deliveryFee: zone?.fee ?? undefined,
      couponCode: couponPreview?.code ?? undefined,
      discountAmount: couponPreview?.discount ?? undefined,
      promotionDiscount: promotionDiscount > 0 ? promotionDiscount : undefined,
      promotions: appliedPromotions.length > 0 ? appliedPromotions.map((p) => p.name) : undefined,
      paymentMethod,
    },
  });

  return {
    id: order.id,
    number: order.number,
    status: 'PENDING',
    fulfilment: input.fulfilment,
    itemsTotal,
    itemCount,
    deliveryFee: zone?.fee ?? 0,
    deliveryZoneName: zone?.name ?? null,
    couponCode: couponPreview?.code ?? null,
    discountAmount: couponPreview?.discount ?? 0,
    promotionDiscount,
    promotions: appliedPromotions,
    branchName: branch?.name ?? null,
    paymentMethod,
    paymentToken: payment?.raw ?? null,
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
        deliveryFee: true,
        deliveryZoneName: true,
        discountAmount: true,
        couponCode: true,
        promotionDiscount: true, // Task 57 — storewide promo savings snapshot
        createdAt: true,
        customerId: true,
        paymentMethod: true,
        paymentStatus: true,
        branch: { select: { name: true } },
        parcel: { select: { code: true, status: true } }, // Task 54 — packaging chip in the queue
      },
    }),
    db.shopOrder.count({ where }),
  ]);

  return {
    items: rows.map((r) => ({
      ...r,
      branchName: r.branch?.name ?? null,
      branch: undefined,
      fulfilment: r.fulfilment as ShopOrderFulfilment,
      status: r.status as ShopOrderStatus,
    })),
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
      deliveryFee: true,
      deliveryZoneName: true,
      discountAmount: true,
      couponCode: true,
      promotionDiscount: true, // Task 57 — storewide promo savings snapshot
      promotionsApplied: true,
      cancelReason: true,
      paymentMethod: true,
      paymentStatus: true,
      paidAt: true,
      createdAt: true,
      updatedAt: true,
      customer: { select: { id: true, name: true, email: true } },
      branch: { select: { id: true, name: true } },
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
      parcel: {
        select: {
          id: true, code: true, status: true, weightGrams: true, notes: true,
          printedCount: true, packedAt: true, dispatchedAt: true, createdAt: true,
        },
      },
      // Task 54 — the org block the admin's online-order receipt prints
      // (header + footer + currency symbol) without a second API call.
      org: { select: { name: true, phone: true, address: true, currencySymbol: true, receiptFooter: true } },
    },
  });
  if (!order) throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');

  // Reservation state — held slices with their locations, so staff can see
  // exactly where the reserved stock sits (and that a hold exists at all).
  const reservations = await db.shopReservation.findMany({
    where: { orderId: order.id },
    select: {
      id: true,
      quantity: true,
      locationId: true,
      location: { select: { name: true, branch: { select: { name: true } } } },
    },
  });

  // Stage 5: gateway attempts that collected (or tried to collect) this order.
  const payments = await db.gatewayPayment.findMany({
    where: { shopOrderId: order.id },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      reference: true,
      amount: true,
      status: true,
      providerStatus: true,
      channel: true,
      momoProvider: true,
      failureReason: true,
      verifySource: true,
      createdAt: true,
      paidAt: true,
    },
  });

  return {
    ...order,
    reservedUnits: reservations.reduce((n, r) => n + r.quantity, 0),
    reservations: reservations.map((r) => ({
      id: r.id,
      quantity: r.quantity,
      locationName: r.location?.name ?? null,
      branchName: r.location?.branch?.name ?? null,
    })),
    payments,
  };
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
    select: { id: true, number: true, status: true, paymentMethod: true, paymentStatus: true },
  });
  if (!order) throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');

  const from = order.status as ShopOrderStatus;
  if (from === toStatus) throw new ApiError(400, 'NO_CHANGE', `The order is already ${toStatus}.`);
  if (!TRANSITIONS[from].includes(toStatus)) {
    throw new ApiError(400, 'INVALID_TRANSITION', `An order cannot move from ${from} to ${toStatus}.`);
  }
  const completing = toStatus === 'COMPLETED';
  if (toStatus === 'CANCELLED') {
    const reason = cancelReason?.trim() ?? '';
    if (reason.length < 3 || reason.length > 300) {
      throw new ApiError(400, 'CANCEL_REASON_REQUIRED', 'A cancellation reason (3–300 characters) is required — the customer may ask why.');
    }
    // Stage 5: never cancel under a live gateway attempt — a late verified
    // payment must not land on a cancelled order. Attempts die on their own
    // within 30 minutes (or Reconcile closes them); cancelling stays possible
    // immediately after.
    const liveAttempt = await db.gatewayPayment.findFirst({
      where: { shopOrderId: id, status: { in: ['pending', 'processing'] } },
      select: { reference: true },
    });
    if (liveAttempt) {
      throw new ApiError(
        409,
        'PAYMENT_ATTEMPT_ACTIVE',
        `A Paystack payment (${liveAttempt.reference}) is still in progress on this order. Wait for it to complete or expire, then cancel — so a late payment can never land on a cancelled order.`
      );
    }
    await db.$transaction(async (tx) => {
      await tx.shopOrder.update({ where: { id }, data: { status: toStatus, cancelReason: reason } });
      await releaseReservations(tx, id); // held stock returns to the shelf
      // Task 54 — a cancelled order's parcel is voided in the same
      // transaction (the row stays as the audit trail, never deleted).
      await voidParcelsForOrder(tx, id);
      await tx.shopOrderEvent.create({
        data: { orderId: id, fromStatus: from, toStatus, note: reason, actorId: userId },
      });
    });
  } else {
    const cleanNote = note?.trim() ? note.trim().slice(0, 300) : null;
    // Stage 5: completing a PAYSTACK order asserts the money arrived through
    // the verified gateway — an UNPAID online order cannot be completed by
    // hand (wait for the payment, or cancel). COD completion keeps asserting
    // settlement at handover (paymentStatus PAID) exactly as in Stage 4.
    if (completing && order.paymentMethod === 'PAYSTACK' && order.paymentStatus !== 'PAID') {
      throw new ApiError(
        409,
        'PAYMENT_NOT_RECEIVED',
        'The online payment for this order has not been verified yet. Complete it after the payment lands (Online Payments → Re-verify recovers a delayed webhook), or cancel it.'
      );
    }
    await db.$transaction(async (tx) => {
      // COMPLETED on a COD order asserts settlement at handover — cash was
      // collected (or the goods were paid for in the agreed way). Stock
      // reservations become real SALE movements in the same transaction.
      await tx.shopOrder.update({
        where: { id },
        data: { status: toStatus, ...(completing && order.paymentMethod === 'COD' ? { paymentStatus: 'PAID' } : {}) },
      });
      if (completing) {
        await consumeReservations(tx, { id, number: order.number }, orgId, userId);
      }
      await tx.shopOrderEvent.create({
        data: { orderId: id, fromStatus: from, toStatus, note: cleanNote, actorId: userId },
      });
    });
  }

  await audit({
    orgId,
    userId: userId ?? undefined,
    action: 'ecommerce.order.status',
    entityType: 'ShopOrder',
    entityId: id,
    meta: { number: order.number, from, to: toStatus, cancelReason: cancelReason?.trim() || undefined, paymentStatus: completing && order.paymentMethod === 'COD' ? 'PAID' : undefined },
  });

  // Task 48: customer lifecycle SMS (admin-managed in Notifications → Customer
  // Order SMS). Fired only here — AFTER the transition committed — so each
  // step texts at most once per order by construction. Never throws.
  const smsKind: CustomerSmsEvent | null =
    toStatus === 'CONFIRMED' || toStatus === 'READY' || toStatus === 'COMPLETED' || toStatus === 'CANCELLED' ? toStatus : null;
  if (smsKind) await sendOrderSmsByOrderId(orgId, id, smsKind);
  // Task 60 — every committed customer-visible step also lands in the
  // customer's own in-app bell with a link to their order (guest orders
  // no-op inside). The state machine guarantees each fires at most once.
  if (smsKind) await notifyShopOrderCustomer(orgId, id, smsKind);

  return getShopOrder(orgId, id);
}
