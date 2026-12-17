// Repent Enterprise — Paystack gateway core: trusted sale preparation, the
// verified payment state machine, and atomic sale completion.
// Developed and Powered by KINGTECH PLC.
//
// INVARIANTS (binding):
//  1. The gateway amount is ALWAYS the total of the server-created sale —
//     never a browser-submitted amount.
//  2. A sale completes (and stock moves) ONLY through finalizeGatewaySale,
//     which runs inside ONE database transaction guarded by an atomic status
//     claim (updateMany where status IN pending/processing). Duplicate webhooks,
//     duplicate polls and races can never double-complete a sale, create a
//     duplicate payment or move stock twice.
//  3. A webhook NEVER completes a sale on its own: every charge.success is
//     re-verified server-side against Paystack's verify API (amount, currency,
//     reference and status all must match) before finalization.
//  4. Network failures reaching Paystack are NEVER mapped to payment failure —
//     attempts stay pending for the reconciler to recover.
import { Prisma } from '@prisma/client';
import { ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { nextCode } from '@/lib/numbering';
import { applyStockMovement, allocateBatchesFEFO } from '@/lib/inventory';
import { postSaleJournal, postLoyaltyEarnJournal } from '@/lib/accounting';
import { bestLineDiscount, taxPortionInclusive } from '@/lib/pricing';
import { resolveStorefront } from '@/lib/storefront';
import { categoryClosure } from '@/lib/categories';
import { verifyTransaction, MOMO_PROVIDERS, type MomoProvider } from '@/lib/paystack';
import type { SessionUser } from '@/lib/auth';

export const GATEWAY_PENDING_STATUSES = ['pending', 'processing'] as const;
export const PAYMENT_TTL_MINUTES = 30; // unpaid attempts expire after this window
export const MAX_LINE_DISCOUNT_BP = 1500; // mirrors POS checkout (15% without approval)

export type GatewaySaleInput = {
  branchId: string;
  storefrontId?: string | null;
  registerSessionId?: string | null;
  clientRef?: string | null;
  customerId?: string | null;
  lines: { productId: string; variantId?: string | null; qty: number; discount?: number | null }[];
  orderDiscount?: number;
  note?: string | null;
};

// ---------------------------------------------------------------------------
// PREPARE — create a PENDING_PAYMENT sale with authoritative server pricing.
// No stock is deducted, no payment is recorded, no journals are posted; all of
// that happens atomically at verified-completion time. Mirrors the validation
// & pricing of /api/pos/checkout (the source of truth for cash sales).
// ---------------------------------------------------------------------------
export async function preparePendingSale(input: GatewaySaleInput, user: SessionUser) {
  const orgId = user.orgId!;
  const branchId = input.branchId;
  const userId = user.id;

  // Idempotent replay: the same clientRef returns the same pending sale.
  if (input.clientRef) {
    const existing = await db.sale.findUnique({
      where: { clientRef: input.clientRef },
      include: { lines: true, payments: true },
    });
    if (existing) {
      if (existing.status !== 'PENDING_PAYMENT') {
        throw new ApiError(409, 'SALE_NOT_PENDING', 'This cart was already processed.');
      }
      return { sale: existing, replayed: true };
    }
  }

  const sf = await resolveStorefront(user, branchId, input.storefrontId ?? null);

  return db.$transaction(async (tx) => {
    const org = await tx.organization.findUnique({ where: { id: orgId } });
    if (!org) throw new ApiError(500, 'NO_ORG', 'Organization not found.');
    const branch = await tx.branch.findUnique({ where: { id: branchId } });
    if (!branch || !branch.isActive) throw new ApiError(400, 'BRANCH_INACTIVE', 'This branch is not active.');

    const sfRow = sf
      ? await tx.storefront.findUnique({
          where: { id: sf.id },
          select: { receiptPrinting: true, categories: { select: { id: true, name: true } } },
        })
      : null;
    const sfCategories = sf ? sfRow?.categories ?? [] : null;
    const centralPrinting = sfRow?.receiptPrinting === 'CENTRAL';

    // ---- Load & validate products; SERVER resolves prices (same as checkout) ----
    const productIds = [...new Set(input.lines.map((l) => l.productId))];
    const products = await tx.product.findMany({
      where: { id: { in: productIds }, orgId },
      include: { taxCategory: true, variants: true },
    });
    const productMap = new Map(products.map((p) => [p.id, p]));
    for (const l of input.lines) {
      const p = productMap.get(l.productId);
      if (!p || !p.isActive) throw new ApiError(400, 'PRODUCT_INVALID', 'A product in the cart is unavailable or inactive.');
      if (l.variantId && !p.variants.some((v) => v.id === l.variantId)) {
        throw new ApiError(400, 'VARIANT_INVALID', 'Invalid product variant in the cart.');
      }
    }

    // ---- POS category entitlements (defense in depth — mirrors checkout) ----
    if (!user.isSuperAdmin) {
      const me = await tx.user.findUnique({ where: { id: userId }, include: { posCategories: { select: { id: true } } } });
      const userGranted = me && me.posCategories.length > 0 ? me.posCategories.map((c) => c.id) : null;
      const shopGranted = sfCategories && sfCategories.length > 0 ? sfCategories.map((c) => c.id) : null;
      if (userGranted || shopGranted) {
        const categoryTree = await tx.category.findMany({ where: { orgId }, select: { id: true, parentId: true } });
        const userAllowed = userGranted ? categoryClosure(categoryTree, userGranted) : null;
        const shopAllowed = shopGranted ? categoryClosure(categoryTree, shopGranted) : null;
        for (const l of input.lines) {
          const p = productMap.get(l.productId)!;
          if (p.categoryId && userAllowed && !userAllowed.has(p.categoryId)) {
            throw new ApiError(403, 'CATEGORY_FORBIDDEN', `${p.name} is outside your POS category access.`);
          }
          if (p.categoryId && shopAllowed && !shopAllowed.has(p.categoryId)) {
            throw new ApiError(403, 'STOREFRONT_FORBIDDEN', `${p.name} is not sold at ${sf!.name}.`);
          }
          if (!p.categoryId && (userAllowed || shopAllowed)) {
            throw new ApiError(403, 'CATEGORY_FORBIDDEN', `${p.name} has no category and cannot be sold under restricted access.`);
          }
        }
      }
    }

    // ---- Discount permissions (session-checked, mirrors checkout) ----
    const canDiscount = user.isSuperAdmin || user.permissions.includes('sales.discount.apply');
    const canDiscountDeep = user.isSuperAdmin || user.permissions.includes('sales.discount.approve');

    // ---- Active promotions (branch-aware) ----
    const now = new Date();
    const promos = (await tx.promotion.findMany({
      where: { orgId, isActive: true, OR: [{ branchId: null }, { branchId }] },
    })).filter((p) => (!p.startsAt || p.startsAt <= now) && (!p.endsAt || p.endsAt >= now));
    const categoryTree = await tx.category.findMany({ where: { orgId }, select: { id: true, parentId: true } });
    const promoSubtrees = new Map<string, Set<string>>();
    for (const pr of promos) {
      if (pr.scope === 'CATEGORY' && pr.categoryId && !promoSubtrees.has(pr.id)) {
        promoSubtrees.set(pr.id, categoryClosure(categoryTree, [pr.categoryId]));
      }
    }

    // ---- Authoritative line values (server pricing) ----
    type LineCalc = {
      productId: string; variantId: string | null; productName: string; sku: string;
      qty: number; unitPrice: number; discount: number; lineTotal: number; costPrice: number; taxAmount: number;
    };
    const lines: LineCalc[] = [];
    let subtotal = 0, discountTotal = 0, taxTotal = 0, costTotal = 0;

    for (const l of input.lines) {
      const p = productMap.get(l.productId)!;
      const variant = l.variantId ? p.variants.find((v) => v.id === l.variantId) : null;
      const unitPrice = variant?.priceOverride ?? p.retailPrice;
      const gross = unitPrice * l.qty;

      let manualDiscount = l.discount ?? 0;
      if (manualDiscount > 0) {
        if (!canDiscount) throw new ApiError(403, 'DISCOUNT_FORBIDDEN', 'You do not have permission to apply discounts.');
        const maxAuto = Math.round((gross * MAX_LINE_DISCOUNT_BP) / 10000);
        if (manualDiscount > maxAuto && !canDiscountDeep) {
          throw new ApiError(403, 'DISCOUNT_APPROVAL_REQUIRED', `Discounts above ${MAX_LINE_DISCOUNT_BP / 100}% require a manager's approval.`);
        }
        if (manualDiscount > gross) manualDiscount = gross;
      }
      const applicable = promos.filter((pr) =>
        (pr.scope === 'ALL' || (pr.scope === 'CATEGORY' && pr.categoryId && !!promoSubtrees.get(pr.id)?.has(p.categoryId ?? '')) || (pr.scope === 'PRODUCT' && pr.productId === p.id)));
      const promoDiscount = bestLineDiscount(applicable, l.qty, unitPrice)?.discount ?? 0;

      const lineNet = gross - manualDiscount - promoDiscount;
      const rateBp = p.taxCategory?.rateBp ?? 0;
      const taxAmount = org.taxInclusive ? taxPortionInclusive(lineNet, rateBp) : Math.round((lineNet * rateBp) / 10000);
      const lineTotal = org.taxInclusive ? lineNet : lineNet + taxAmount;

      subtotal += gross;
      discountTotal += manualDiscount + promoDiscount;
      taxTotal += taxAmount;
      costTotal += p.costPrice * l.qty;
      lines.push({
        productId: p.id, variantId: variant?.id ?? null, productName: p.name,
        sku: variant?.sku ?? p.sku, qty: l.qty, unitPrice,
        discount: manualDiscount + promoDiscount, lineTotal, costPrice: p.costPrice, taxAmount,
      });
    }

    if (input.orderDiscount && input.orderDiscount > 0) {
      if (!canDiscount) throw new ApiError(403, 'DISCOUNT_FORBIDDEN', 'You do not have permission to apply discounts.');
      if (input.orderDiscount > discountTotal + 100 && !canDiscountDeep) {
        throw new ApiError(403, 'DISCOUNT_APPROVAL_REQUIRED', 'Large order discounts require a manager\u2019s approval.');
      }
      discountTotal += input.orderDiscount;
    }

    const total = lines.reduce((s, l) => s + l.lineTotal, 0) - (input.orderDiscount ?? 0);
    if (total <= 0) throw new ApiError(400, 'INVALID_TOTAL', 'The gateway cannot collect zero or negative amounts.');

    // ---- Register session validation (mirrors checkout) ----
    let registerSessionId = input.registerSessionId ?? null;
    if (registerSessionId) {
      const sess = await tx.registerSession.findFirst({
        where: {
          id: registerSessionId, status: 'OPEN', userId,
          register: { branchId, ...(sf ? { OR: [{ storefrontId: sf.id }, { storefrontId: null }] } : {}) },
        },
      });
      if (!sess) throw new ApiError(400, 'SESSION_INVALID', 'No open register session for this cashier. Open one from the POS.');
    }

    const customer = input.customerId ? await tx.customer.findFirst({ where: { id: input.customerId, orgId } }) : null;
    if (input.customerId && !customer) throw new ApiError(400, 'CUSTOMER_INVALID', 'Customer not found.');

    // ---- Create the PENDING_PAYMENT sale ----
    const code = await nextCode(tx, orgId, 'sale', 'RCP');
    const sale = await tx.sale.create({
      data: {
        orgId, branchId, storefrontId: sf?.id ?? null, registerSessionId, userId, code,
        customerId: customer?.id ?? null,
        channel: 'RETAIL',
        status: 'PENDING_PAYMENT',
        subtotal, discountTotal, taxTotal, total,
        paidTotal: 0, changeDue: 0, costTotal,
        loyaltyPointsRedeemed: 0,
        note: input.note ?? null,
        clientRef: input.clientRef ?? null,
        source: 'ONLINE',
        lines: { create: lines.map((l) => ({
          productId: l.productId, variantId: l.variantId, productName: l.productName, sku: l.sku,
          qty: l.qty, unitPrice: l.unitPrice, discount: l.discount, lineTotal: l.lineTotal,
          costPrice: l.costPrice, taxAmount: l.taxAmount,
        })) },
      },
      include: { lines: true, payments: true, branch: true, customer: true },
    });

    return {
      sale: { ...sale, storefront: sf ? { id: sf.id, name: sf.name, code: sf.code } : null },
      replayed: false,
    };
  }, { timeout: 30000 });
}

// ---------------------------------------------------------------------------
// FINALIZE — complete a verified gateway sale. Exactly-once via atomic claim.
// ---------------------------------------------------------------------------
export async function finalizeGatewaySale(
  payment: { id: string; amount: number; reference: string; channel: string | null; createdBy: string | null },
  verified: { channel?: string | null; providerRef?: string | null; paidAt?: string | null; source: string },
) {
  const method = channelToMethod(verified.channel ?? payment.channel);
  const finalChannel = verified.channel ?? payment.channel;

  const result = await db.$transaction(async (tx) => {
    // ---- Atomic claim: only one caller ever transitions pending → successful ----
    const claim = await tx.gatewayPayment.updateMany({
      where: { id: payment.id, status: { in: [...GATEWAY_PENDING_STATUSES] } },
      data: {
        status: 'successful',
        channel: finalChannel,
        providerRef: verified.providerRef ?? undefined,
        paidAt: verified.paidAt ? new Date(verified.paidAt) : new Date(),
        verifiedAt: new Date(),
        verifySource: verified.source,
        failureReason: null,
      },
    });
    if (claim.count === 0) {
      const current = await tx.gatewayPayment.findUnique({ where: { id: payment.id } });
      return { alreadyFinal: true, sale: null as any, payment: current };
    }

    const gp = await tx.gatewayPayment.findUnique({ where: { id: payment.id }, include: { sale: true } });
    if (!gp) throw new ApiError(500, 'PAYMENT_GONE', 'Gateway payment vanished.');
    const sale = await tx.sale.findUnique({ where: { id: gp.saleId }, include: { lines: true } });
    if (!sale) throw new ApiError(500, 'SALE_GONE', 'Sale vanished.');
    if (sale.status !== 'PENDING_PAYMENT') {
      // Someone already completed/voided this sale (a manual race with the
      // webhook). Money taken without a completed sale is a reconciliation
      // incident — surface it loudly, never silently ignore.
      await tx.notification.create({
        data: {
          orgId: sale.orgId, title: 'Gateway payment needs review',
          body: `Payment ${gp.reference} was verified but sale ${sale.code} is ${sale.status}. Review it in Online Payments.`,
          type: 'WARNING',
        },
      });
      await tx.gatewayPayment.update({ where: { id: gp.id }, data: { failureReason: 'SALE_NOT_PENDING_ON_SUCCESS' } });
      return { alreadyFinal: true, sale: null as any, payment: gp };
    }

    // ---- SalePayment (gateway-verified: CONFIRMED + linked; manual transfers
    //      never carry gatewayPaymentId — they stay PENDING_VERIFICATION) ----
    const salePayment = await tx.salePayment.create({
      data: {
        saleId: sale.id, method, amount: gp.amount, tendered: null,
        reference: gp.reference, status: 'CONFIRMED', recordedBy: gp.createdBy,
        gatewayPaymentId: gp.id,
      },
    });
    await tx.gatewayPayment.update({ where: { id: gp.id }, data: { salePaymentId: salePayment.id } });

    // ---- Stock deduction (mirror of checkout; the money is already collected
    //      so a shortage is completed with negative stock and reported) ----
    const branchLocations = await tx.stockLocation.findMany({ where: { branchId: sale.branchId, isActive: true } });
    let locIds: string[];
    let shopLocIds: Set<string> | null = null;
    if (sale.storefrontId) {
      const shopLocs = branchLocations.filter((l) => l.storefrontId === sale.storefrontId);
      const sharedLocs = branchLocations.filter((l) => l.storefrontId === null);
      shopLocIds = new Set(shopLocs.map((l) => l.id));
      locIds = [...shopLocs.map((l) => l.id), ...sharedLocs.map((l) => l.id)];
    } else {
      locIds = branchLocations.map((l) => l.id);
    }

    const shortages: string[] = [];
    const products = await tx.product.findMany({ where: { id: { in: sale.lines.map((l) => l.productId) } } });
    const trackMap = new Map(products.map((p) => [p.id, p]));
    for (const line of sale.lines) {
      const p = trackMap.get(line.productId);
      if (!p || !p.trackStock) continue;
      let remaining = line.qty;
      if (p.trackBatches) {
        for (const locId of locIds) {
          if (remaining <= 0) break;
          const allocs = await allocateBatchesFEFO(tx, line.productId, locId, remaining, { includeExpired: true }).catch(() => [] as { batchId: string; qty: number }[]);
          for (const a of allocs) {
            if (remaining <= 0) break;
            const take = Math.min(a.qty, remaining);
            await applyStockMovement(tx, {
              orgId: sale.orgId, productId: line.productId, variantId: line.variantId, locationId: locId, batchId: a.batchId,
              type: 'SALE', quantity: -take, refType: 'Sale', refId: sale.id, userId: gp.createdBy,
              allowNegative: true,
            });
            remaining -= take;
          }
        }
      }
      if (remaining > 0) {
        const bals = await tx.inventoryBalance.findMany({
          where: { productId: line.productId, variantId: line.variantId, locationId: { in: locIds }, quantity: { gt: 0 } },
          orderBy: { quantity: 'desc' },
        });
        if (shopLocIds) bals.sort((a, b) => (shopLocIds.has(b.locationId) ? 1 : 0) - (shopLocIds.has(a.locationId) ? 1 : 0));
        for (const b of bals) {
          if (remaining <= 0) break;
          const take = Math.min(b.quantity, remaining);
          await applyStockMovement(tx, {
            orgId: sale.orgId, productId: line.productId, variantId: line.variantId, locationId: b.locationId,
            type: 'SALE', quantity: -take, refType: 'Sale', refId: sale.id, userId: gp.createdBy,
            allowNegative: true, // money already collected — the sale must complete
          });
          remaining -= take;
        }
        if (remaining > 0 && locIds.length > 0) {
          await applyStockMovement(tx, {
            orgId: sale.orgId, productId: line.productId, variantId: line.variantId, locationId: locIds[0],
            type: 'SALE', quantity: -remaining, refType: 'Sale', refId: sale.id, userId: gp.createdBy,
            allowNegative: true, reason: `Online-paid sale completed short on ${line.productName}`,
          });
          shortages.push(line.productName);
        }
      }
    }

    if (shortages.length > 0) {
      await tx.notification.create({
        data: {
          orgId: sale.orgId, title: 'Online-paid sale completed short on stock',
          body: `Gateway sale ${sale.code} completed with negative stock on: ${shortages.join(', ')}. Review inventory.`,
          type: 'WARNING',
        },
      });
    }

    // ---- Loyalty earn (mirror of checkout; redemption is not offered on
    //      gateway-paid sales — see docs/PAYSTACK_INTEGRATION.md limitations) ----
    const loyaltyCfgSetting = await tx.setting.findUnique({ where: { orgId_key: { orgId: sale.orgId, key: 'loyalty' } } });
    const loyalty = loyaltyCfgSetting ? JSON.parse(loyaltyCfgSetting.value) : { enabled: false, earnPointsPerCedi: 1, pointValueMinor: 5, minRedeemPoints: 100 };
    let pointsEarned = 0;
    if (loyalty.enabled && sale.customerId && sale.total > 0) {
      pointsEarned = Math.floor((sale.total / 100) * (loyalty.earnPointsPerCedi ?? 1));
      if (pointsEarned > 0) {
        const account = await tx.loyaltyAccount.upsert({
          where: { customerId: sale.customerId },
          create: { customerId: sale.customerId, pointsBalance: pointsEarned },
          update: { pointsBalance: { increment: pointsEarned } },
        });
        await tx.loyaltyTransaction.create({
          data: { accountId: account.id, type: 'EARN', points: pointsEarned, saleId: sale.id, note: `Earned on ${sale.code} (online payment)`, createdBy: gp.createdBy },
        });
        await postLoyaltyEarnJournal(tx, { orgId: sale.orgId, saleId: sale.id, pointsValueMinor: pointsEarned * (loyalty.pointValueMinor ?? 5), userId: gp.createdBy });
      }
    }

    // ---- Complete the sale ----
    await tx.sale.update({
      where: { id: sale.id },
      data: { status: 'COMPLETED', paidTotal: gp.amount, changeDue: 0, loyaltyPointsEarned: pointsEarned },
    });

    // ---- Central receipt printing (mirror of checkout) ----
    const sfRow = sale.storefrontId
      ? await tx.storefront.findUnique({ where: { id: sale.storefrontId }, select: { receiptPrinting: true } })
      : null;
    let queuedForCentralPrinting = false;
    if (sfRow?.receiptPrinting === 'CENTRAL') {
      await tx.receiptQueueItem.create({ data: { orgId: sale.orgId, branchId: sale.branchId, saleId: sale.id, storefrontId: sale.storefrontId } });
      queuedForCentralPrinting = true;
    }

    // ---- Register session totals ----
    if (sale.registerSessionId) {
      const data: Prisma.RegisterSessionUpdateInput = {};
      if (method === 'MOMO') data.momoTotal = { increment: gp.amount };
      else if (method === 'CARD') data.cardTotal = { increment: gp.amount };
      else if (method === 'BANK') data.bankTotal = { increment: gp.amount };
      await tx.registerSession.update({ where: { id: sale.registerSessionId }, data });
    }

    // ---- Double-entry accounting ----
    await postSaleJournal(tx, {
      orgId: sale.orgId, saleId: sale.id, saleCode: sale.code, userId: gp.createdBy,
      payments: [{ method, amount: gp.amount }],
      total: sale.total, taxTotal: sale.taxTotal, costTotal: sale.costTotal,
    });

    const saved = await tx.sale.findUnique({
      where: { id: sale.id },
      include: { lines: true, payments: true, branch: true, storefront: { select: { name: true, code: true } }, customer: true, user: { select: { name: true } } },
    });
    const org = await tx.organization.findUnique({ where: { id: sale.orgId }, select: { name: true, receiptFooter: true, currencySymbol: true, taxInclusive: true } });

    return { alreadyFinal: false, sale: { ...saved, org }, pointsEarned, queuedForCentralPrinting };
  }, { timeout: 45000 });

  if (result.alreadyFinal) return result;
  await audit({
    orgId: result.sale?.orgId ?? undefined,
    action: 'payment.gateway.completed',
    entityType: 'GatewayPayment',
    entityId: payment.id,
    meta: { reference: payment.reference, saleCode: result.sale?.code, amount: payment.amount, method, source: verified.source },
  });
  return result;
}

// ---------------------------------------------------------------------------
// VERIFIED STATE MACHINE — Paystack verify → our status. The single path for
// webhook handling, POS polling, redirect returns and admin reconciliation.
// ---------------------------------------------------------------------------
export type SyncOutcome = {
  status: string;
  reason?: string;
  completed?: boolean;
  mismatch?: boolean;
  verifyFailed?: boolean;
};

export async function syncGatewayPayment(
  gp: { id: string; reference: string; amount: number; currency: string; status: string; expiresAt: Date; saleId: string; orgId: string; createdAt: Date },
  source: 'webhook' | 'poll' | 'redirect' | 'reconcile' | 'admin',
): Promise<SyncOutcome> {
  // Terminal states never re-sync.
  if (!GATEWAY_PENDING_STATUSES.includes(gp.status as any)) {
    return { status: gp.status };
  }

  const outcome = await verifyTransaction(gp.reference);
  if (!outcome.found) {
    if (outcome.reason === 'not_found') {
      // Paystack never saw this reference. Grace window: a charge created
      // seconds ago may not be queryable yet — never hard-fail a young attempt.
      const ageMs = Date.now() - gp.createdAt.getTime();
      if (ageMs < 2 * 60 * 1000) {
        await db.gatewayPayment.update({ where: { id: gp.id }, data: { lastCheckedAt: new Date() } });
        return { status: gp.status, verifyFailed: true, reason: 'Provider not queryable yet' };
      }
      await markTerminal(gp.id, 'failed', 'NOT_FOUND_AT_PROVIDER', source);
      return { status: 'failed', reason: 'NOT_FOUND_AT_PROVIDER' };
    }
    // Unreachable/inconclusive — stays pending for the next poll/reconcile.
    await db.gatewayPayment.update({ where: { id: gp.id }, data: { lastCheckedAt: new Date(), providerStatus: 'unreachable' } });
    return { status: gp.status, verifyFailed: true, reason: outcome.message ?? 'Provider unreachable' };
  }

  const tx = outcome.tx;
  const now = new Date();

  // ---- FAILED ----
  if (tx.status === 'failed') {
    await markTerminal(gp.id, 'failed', tx.gatewayResponse || 'Provider reported failed', source, tx);
    return { status: 'failed', reason: tx.gatewayResponse ?? 'FAILED' };
  }

  // ---- ABANDONED → cancelled while young (a quick retry stays possible),
  //      expired once past the attempt's TTL ----
  if (tx.status === 'abandoned') {
    const expired = now > gp.expiresAt;
    await markTerminal(gp.id, expired ? 'expired' : 'cancelled', 'Customer did not complete the payment', source, tx);
    return { status: expired ? 'expired' : 'cancelled', reason: 'ABANDONED' };
  }

  // ---- PAST TTL while still unpaid at the provider → expired ----
  if (now > gp.expiresAt && tx.status !== 'success' && tx.status !== 'reversed') {
    await markTerminal(gp.id, 'expired', 'Attempt window elapsed', source, tx);
    return { status: 'expired', reason: 'TTL' };
  }

  // ---- REVERSED (chargeback / provider reversal) ----
  if (tx.status === 'reversed') {
    await markTerminal(gp.id, 'reversed', 'Payment reversed by provider', source, tx);
    return { status: 'reversed', reason: 'REVERSED' };
  }

  // ---- SUCCESS — full validation before anything completes ----
  if (tx.status === 'success') {
    if (tx.amount !== gp.amount) {
      // Amount mismatch: money may have moved but MUST NOT complete the sale.
      await markTerminal(gp.id, 'failed', `AMOUNT_MISMATCH (provider ${tx.amount}, expected ${gp.amount})`, source, tx);
      await db.notification.create({
        data: { orgId: gp.orgId, title: 'Gateway payment amount mismatch', body: `Payment ${gp.reference} verified with GH₵ ${(tx.amount / 100).toFixed(2)} but the sale expects GH₵ ${(gp.amount / 100).toFixed(2)}. Manual review required in Online Payments.`, type: 'CRITICAL' },
      });
      await audit({
        orgId: gp.orgId, action: 'payment.gateway.amount_mismatch', outcome: 'FAILURE',
        entityType: 'GatewayPayment', entityId: gp.id,
        meta: { reference: gp.reference, providerAmount: tx.amount, expectedAmount: gp.amount },
      });
      return { status: 'failed', mismatch: true, reason: 'AMOUNT_MISMATCH' };
    }
    if (tx.currency !== gp.currency) {
      await markTerminal(gp.id, 'failed', `CURRENCY_MISMATCH (provider ${tx.currency}, expected ${gp.currency})`, source, tx);
      await db.notification.create({
        data: { orgId: gp.orgId, title: 'Gateway payment currency mismatch', body: `Payment ${gp.reference} was verified in ${tx.currency} instead of GHS. Manual review required.`, type: 'CRITICAL' },
      });
      return { status: 'failed', mismatch: true, reason: 'CURRENCY_MISMATCH' };
    }
    if (tx.reference !== gp.reference) {
      await markTerminal(gp.id, 'failed', 'REFERENCE_MISMATCH', source, tx);
      return { status: 'failed', mismatch: true, reason: 'REFERENCE_MISMATCH' };
    }
    // All checks pass → exactly-once completion.
    const fin = await finalizeGatewaySale(
      { id: gp.id, amount: gp.amount, reference: gp.reference, channel: tx.channel, createdBy: null },
      { channel: tx.channel, providerRef: tx.providerRef, paidAt: tx.paidAt, source },
    );
    return { status: 'successful', completed: !fin.alreadyFinal };
  }

  // ---- Ongoing / pending / processing / queued / pay_offline / send_otp … ----
  await db.gatewayPayment.update({
    where: { id: gp.id },
    data: { status: 'processing', providerStatus: tx.status, lastCheckedAt: now },
  });
  return { status: 'processing' };
}

async function markTerminal(
  id: string, status: string, reason: string, source: string,
  tx?: { status: string; providerRef: string | null; channel: string | null },
) {
  await db.gatewayPayment.updateMany({
    where: { id, status: { in: [...GATEWAY_PENDING_STATUSES] } },
    data: {
      status, failureReason: reason, verifySource: source,
      providerStatus: tx?.status ?? undefined,
      ...(tx?.providerRef ? { providerRef: tx.providerRef } : {}),
      lastCheckedAt: new Date(),
    },
  });
}

export function channelToMethod(channel: string | null): 'MOMO' | 'CARD' | 'BANK' {
  if (channel === 'mobile_money') return 'MOMO';
  if (channel === 'bank' || channel === 'bank_transfer' || channel === 'bank_transfer_financial') return 'BANK';
  return 'CARD'; // card, ussd, qr, apple_pay… booked as card-clearing
}

export function momoProviderLabel(code: string | null): string {
  if (!code) return '';
  const meta = MOMO_PROVIDERS[code as MomoProvider];
  return meta?.label ?? code.toUpperCase();
}
