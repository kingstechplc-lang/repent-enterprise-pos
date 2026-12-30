// Repent Enterprise — POS checkout. Atomic, idempotent (clientRef), server-priced.
// Persists sale + lines + payments + stock movements + journals + loyalty in ONE
// database transaction. A retried request NEVER duplicates a sale.
// Developed and Powered by KINGSTECH PLC.
import { after } from 'next/server';
import { z } from 'zod';
import { route, validate, ApiError, audit, requireBranch } from '@/lib/api';
import { db } from '@/lib/db';
import { nextCode } from '@/lib/numbering';
import { applyStockMovement, allocateBatchesFEFO } from '@/lib/inventory';
import { checkStockAlerts } from '@/lib/notifications';
import { queueSaleReceipt } from '@/lib/comms/events';
import { processCommsQueue } from '@/lib/comms/engine';
import { postSaleJournal, postLoyaltyEarnJournal } from '@/lib/accounting';
import { bestLineDiscount, taxPortionInclusive } from '@/lib/pricing';
import { resolveStorefront } from '@/lib/storefront';
import { categoryClosure } from '@/lib/categories';
import { verifyCreditApprover, customerOutstanding } from '@/lib/credit';
import { Prisma } from '@prisma/client';

const schema = z.object({
  branchId: z.string().min(1),
  storefrontId: z.string().nullish(), // shop context (ignored for shop-bound cashiers — their own shop always wins)
  registerSessionId: z.string().nullish(),
  clientRef: z.string().max(80).nullish(),
  customerId: z.string().nullish(),
  lines: z.array(z.object({
    productId: z.string(),
    variantId: z.string().nullish(),
    qty: z.number().int().positive().max(100000),
    discount: z.number().int().min(0).nullish(), // manual line discount (minor units)
  })).min(1, 'Cart is empty'),
  orderDiscount: z.number().int().min(0).default(0),
  payments: z.array(z.object({
    method: z.enum(['CASH', 'CARD', 'MOMO', 'BANK', 'CREDIT', 'LOYALTY']),
    amount: z.number().int().positive(),
    tendered: z.number().int().nullish(),
    reference: z.string().max(120).nullish(),
  })).min(1, 'At least one payment is required'),
  loyaltyRedeemPoints: z.number().int().min(0).nullish(),
  note: z.string().max(500).nullish(),
  // Task 67 — the moment this sale was actually completed AT THE TILL (ISO 8601).
  // Offline sales sync minutes or hours after the customer walked away; the
  // receipt, sales history and reports must show the TRUE sale time, not the
  // moment the sync happened. Sanitized below (future-drift / stale guards).
  soldAt: z.string().refine((v) => !Number.isNaN(new Date(v).getTime()), 'Invalid sale timestamp').nullish(),
  // Task 61 — purchase credits (physical shops): required whenever a payment
  // row carries method CREDIT. The APPROVER is an admin (wholesale.credit.manage
  // or super admin) who unlocks this specific credit sale with their own
  // credentials at the till; the cashier never holds credit power alone.
  credit: z
    .object({
      approverEmail: z.string().trim().min(3).max(160),
      approverPassword: z.string().min(1).max(128),
      note: z.string().trim().max(300).nullish(),
    })
    .nullish(),
});

const MAX_LINE_DISCOUNT_BP = 1500; // 15% without approval permission

export const POST = route({ permission: 'sales.create' }, async (ctx) => {
  const input = validate(schema, ctx.body);
  const orgId = ctx.user.orgId!;
  const branchId = requireBranch(ctx.user, input.branchId);
  const userId = ctx.user.id;
  const canDiscount = ctx.user.isSuperAdmin || ctx.user.permissions.includes('sales.discount.apply');
  const canDiscountDeep = ctx.user.isSuperAdmin || ctx.user.permissions.includes('sales.discount.approve');

  // Shop (storefront) context: shop-bound cashiers are ALWAYS their own shop;
  // managers may pass the shop they are currently operating.
  const sf = await resolveStorefront(ctx.user, branchId, input.storefrontId ?? null);
  // Receipt printing mode of the shop (DIRECT = own printer / CENTRAL = queue
  // for the Receipt Print Center) — captured with the category fetch.
  const sfRow = sf
    ? await db.storefront.findUnique({
        where: { id: sf.id },
        select: { receiptPrinting: true, categories: { select: { id: true, name: true } } },
      })
    : null;
  const centralPrinting = sfRow?.receiptPrinting === 'CENTRAL';
  const sfCategories = sf ? sfRow?.categories ?? [] : null;

  // ---- Idempotency: replay-safe offline sync ----
  if (input.clientRef) {
    const existing = await db.sale.findUnique({
      where: { clientRef: input.clientRef },
      include: { lines: true, payments: true, branch: true, customer: true },
    });
    if (existing) {
      if (existing.status === 'PENDING_PAYMENT') {
        throw new ApiError(409, 'PAYMENT_PENDING', 'This cart is awaiting an online payment — complete or cancel it from the POS online payment flow.');
      }
      const queued = await db.receiptQueueItem.findUnique({ where: { saleId: existing.id } });
      return { replayed: true, sale: existing, queuedForCentralPrinting: !!queued };
    }
  }

  const offline = !!ctx.searchParams.get('offline');

  // ---- Task 67 — true sale time ----
  // soldAt is captured the instant the cashier completes the sale (even while
  // offline). It becomes the sale's permanent createdAt — the timestamp every
  // receipt, list and report reads — unless it fails the sanity guards: garbage
  // input, a clock more than 5 minutes ahead of the server, or a timestamp
  // older than 45 days (beyond any honest outage). Failing guards fall back to
  // the server's now, exactly the pre-Task-67 behaviour.
  const soldAt = (() => {
    if (!input.soldAt) return null;
    const t = new Date(input.soldAt);
    if (Number.isNaN(t.getTime())) return null;
    const skew = t.getTime() - Date.now();
    if (skew > 5 * 60_000) return null; // >5 min in the future — client clock drift; don't trust it
    if (skew < -45 * 86_400_000) return null; // >45 days old — stale beyond any honest offline period
    return t;
  })();

  const result = await db.$transaction(async (tx) => {
    const org = await tx.organization.findUnique({ where: { id: orgId } });
    if (!org) throw new ApiError(500, 'NO_ORG', 'Organization not found.');
    const loyaltyCfg = await tx.setting.findUnique({ where: { orgId_key: { orgId, key: 'loyalty' } } });
    const loyalty = loyaltyCfg ? JSON.parse(loyaltyCfg.value) : { enabled: false, earnPointsPerCedi: 1, pointValueMinor: 5, minRedeemPoints: 100 };
    const posCfgSetting = await tx.setting.findUnique({ where: { orgId_key: { orgId, key: 'pos' } } });
    const posCfg = posCfgSetting ? JSON.parse(posCfgSetting.value) : { allowOversell: false };

    const branch = await tx.branch.findUnique({ where: { id: branchId } });
    if (!branch || !branch.isActive) throw new ApiError(400, 'BRANCH_INACTIVE', 'This branch is not active.');

    // ---- Load & validate products; SERVER resolves prices ----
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
        throw new ApiError(400, 'VARIANT_INVALID', 'Invalid product variant in cart.');
      }
    }

    // ---- POS category access (defense in depth) ----
    // The bootstrap catalog is already filtered per cashier; this re-check makes
    // the restriction UNBYPASSABLE for crafted requests (and offline sync).
    // It enforces BOTH the user's POS entitlement AND the shop's catalog.
    // Grants are SUBTREE grants: entitlement to a category covers every product
    // filed under its children (products live on leaf categories).
    if (!ctx.user.isSuperAdmin) {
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
            throw new ApiError(403, 'CATEGORY_FORBIDDEN', `${p.name} is outside your POS category access. Ask a manager to widen your entitlement.`);
          }
          if (p.categoryId && shopAllowed && !shopAllowed.has(p.categoryId)) {
            throw new ApiError(403, 'STOREFRONT_FORBIDDEN', `${p.name} is not sold at ${sf!.name}. It belongs to another shop.`);
          }
          if (!p.categoryId && (userAllowed || shopAllowed)) {
            throw new ApiError(403, 'CATEGORY_FORBIDDEN', `${p.name} has no category and cannot be sold under restricted access.`);
          }
        }
      }
    }

    // ---- Active promotions (branch-aware) ----
    const now = new Date();
    const promos = (await tx.promotion.findMany({
      where: { orgId, isActive: true, OR: [{ branchId: null }, { branchId }] },
    })).filter((p) => (!p.startsAt || p.startsAt <= now) && (!p.endsAt || p.endsAt >= now));
    // CATEGORY-scope promotions apply to the category's whole SUBTREE (a promo
    // on "Mother & Babycare" discounts every product under its children too).
    const categoryTree = await tx.category.findMany({ where: { orgId }, select: { id: true, parentId: true } });
    const promoSubtrees = new Map<string, Set<string>>();
    for (const pr of promos) {
      if (pr.scope === 'CATEGORY' && pr.categoryId && !promoSubtrees.has(pr.id)) {
        promoSubtrees.set(pr.id, categoryClosure(categoryTree, [pr.categoryId]));
      }
    }

    // ---- Compute authoritative line values ----
    type LineCalc = {
      productId: string; variantId: string | null; productName: string; sku: string;
      qty: number; unitPrice: number; manualDiscount: number; promoDiscount: number;
      lineNet: number; taxAmount: number; lineTotal: number; costPrice: number; promoName?: string;
    };
    const lines: LineCalc[] = [];
    let subtotal = 0, discountTotal = 0, taxTotal = 0, costTotal = 0;

    for (const l of input.lines) {
      const p = productMap.get(l.productId)!;
      const variant = l.variantId ? p.variants.find((v) => v.id === l.variantId) : null;
      const unitPrice = variant?.priceOverride ?? p.retailPrice;
      const gross = unitPrice * l.qty;

      // Manual discount — permission + depth checks
      let manualDiscount = l.discount ?? 0;
      if (manualDiscount > 0) {
        if (!canDiscount) throw new ApiError(403, 'DISCOUNT_FORBIDDEN', 'You do not have permission to apply discounts.');
        const maxAuto = Math.round((gross * MAX_LINE_DISCOUNT_BP) / 10000);
        if (manualDiscount > maxAuto && !canDiscountDeep) {
          throw new ApiError(403, 'DISCOUNT_APPROVAL_REQUIRED', `Discounts above ${MAX_LINE_DISCOUNT_BP / 100}% require a manager's approval.`);
        }
        if (manualDiscount > gross) manualDiscount = gross;
      }

      // Automatic promotion (best for customer)
      const applicable = promos.filter((pr) =>
        (pr.scope === 'ALL' || (pr.scope === 'CATEGORY' && pr.categoryId && !!promoSubtrees.get(pr.id)?.has(p.categoryId ?? '')) || (pr.scope === 'PRODUCT' && pr.productId === p.id)));
      const promo = bestLineDiscount(applicable, l.qty, unitPrice);
      const promoDiscount = promo?.discount ?? 0;

      const lineNet = gross - manualDiscount - promoDiscount;
      const rateBp = p.taxCategory?.rateBp ?? 0;
      const taxAmount = org.taxInclusive
        ? taxPortionInclusive(lineNet, rateBp)
        : Math.round((lineNet * rateBp) / 10000);
      const lineTotal = org.taxInclusive ? lineNet : lineNet + taxAmount;

      subtotal += gross;
      discountTotal += manualDiscount + promoDiscount;
      taxTotal += taxAmount;
      costTotal += p.costPrice * l.qty;

      lines.push({
        productId: p.id, variantId: variant?.id ?? null, productName: p.name,
        sku: variant?.sku ?? p.sku, qty: l.qty, unitPrice,
        manualDiscount, promoDiscount, lineNet, taxAmount, lineTotal,
        costPrice: p.costPrice, promoName: promo?.name,
      });
    }

    // Order-level discount
    if (input.orderDiscount > 0) {
      if (!canDiscount) throw new ApiError(403, 'DISCOUNT_FORBIDDEN', 'You do not have permission to apply discounts.');
      if (input.orderDiscount > discountTotal + 100 && !canDiscountDeep) {
        throw new ApiError(403, 'DISCOUNT_APPROVAL_REQUIRED', 'Large order discounts require a manager\'s approval.');
      }
      discountTotal += input.orderDiscount;
    }

    const total = lines.reduce((s, l) => s + l.lineTotal, 0) - input.orderDiscount;
    if (total < 0) throw new ApiError(400, 'INVALID_TOTAL', 'Total cannot be negative.');

    // ---- Stock validation & deduction ----
    // Shop context: sell from the SHOP's locations first, then the branch's
    // shared floor (storefrontId null) — never from OTHER shops' locations.
    // No shop context: all branch locations (unchanged behaviour).
    const branchLocations = await tx.stockLocation.findMany({ where: { branchId, isActive: true } });
    let locIds: string[];
    let shopLocIds: Set<string> | null = null;
    if (sf) {
      const shopLocs = branchLocations.filter((l) => l.storefrontId === sf.id);
      const sharedLocs = branchLocations.filter((l) => l.storefrontId === null);
      shopLocIds = new Set(shopLocs.map((l) => l.id));
      locIds = [...shopLocs.map((l) => l.id), ...sharedLocs.map((l) => l.id)];
    } else {
      locIds = branchLocations.map((l) => l.id);
    }
    if (locIds.length === 0) throw new ApiError(400, 'NO_STOCK_LOCATION', 'This branch has no stock locations configured.');

    const shortages: { productId: string; productName: string; requested: number; available: number }[] = [];
    for (const line of lines) {
      const p = productMap.get(line.productId)!;
      if (!p.trackStock) continue;
      const avail = await tx.inventoryBalance.aggregate({
        where: { productId: line.productId, variantId: line.variantId, locationId: { in: locIds } },
        _sum: { quantity: true },
      });
      const available = avail._sum.quantity ?? 0;
      if (available < line.qty) {
        if (offline) {
          // Offline policy: complete the sale, record the conflict for review
          shortages.push({ productId: p.id, productName: p.name, requested: line.qty, available });
        } else if (!posCfg.allowOversell) {
          throw new ApiError(400, 'INSUFFICIENT_STOCK', `Insufficient stock for ${p.name} (available: ${available}).`);
        }
      }
    }

    // ---- Payments ----
    const methodTypes = new Set((await tx.paymentMethod.findMany({ where: { orgId, isActive: true } })).map((m) => m.type));
    let loyaltyRedeemAmount = 0;
    let loyaltyRedeemPoints = 0;

    let customer = input.customerId ? await tx.customer.findFirst({ where: { id: input.customerId, orgId }, include: { loyaltyAccount: true } }) : null;
    if (input.customerId && !customer) throw new ApiError(400, 'CUSTOMER_INVALID', 'Customer not found.');

    if (input.loyaltyRedeemPoints && input.loyaltyRedeemPoints > 0) {
      if (!customer?.loyaltyAccount) throw new ApiError(400, 'NO_LOYALTY_ACCOUNT', 'This customer has no loyalty account.');
      if (!loyalty.enabled) throw new ApiError(400, 'LOYALTY_DISABLED', 'Loyalty is not enabled.');
      if (input.loyaltyRedeemPoints < (loyalty.minRedeemPoints ?? 100)) {
        throw new ApiError(400, 'MIN_REDEEM', `Minimum redemption is ${loyalty.minRedeemPoints} points.`);
      }
      if (input.loyaltyRedeemPoints > customer.loyaltyAccount.pointsBalance) {
        throw new ApiError(400, 'INSUFFICIENT_POINTS', 'Customer does not have enough loyalty points.');
      }
      loyaltyRedeemPoints = input.loyaltyRedeemPoints;
      loyaltyRedeemAmount = loyaltyRedeemPoints * (loyalty.pointValueMinor ?? 5);
      if (loyaltyRedeemAmount > total) {
        throw new ApiError(400, 'REDEEM_EXCEEDS_TOTAL', 'Loyalty redemption exceeds the sale total.');
      }
    }

    const paymentRows: { method: string; amount: number; tendered: number | null; reference: string | null; status: string }[] = [];
    for (const pay of input.payments) {
      // CREDIT is a BUILT-IN receivable method (Task 61) — like LOYALTY, it is
      // never a configured PaymentMethod row: the till only offers it against
      // an admin-approved credit account, and the credit branch below owns
      // every rule (customer, limit, approver credentials).
      if (pay.method !== 'LOYALTY' && pay.method !== 'CREDIT' && !methodTypes.has(pay.method)) {
        throw new ApiError(400, 'METHOD_INVALID', `Payment method ${pay.method} is not available.`);
      }
      const requiresRef = pay.method === 'CARD' || pay.method === 'MOMO' || pay.method === 'BANK';
      if (requiresRef && !pay.reference) {
        throw new ApiError(400, 'REFERENCE_REQUIRED', `A transaction reference is required for ${pay.method} payments.`);
      }
      paymentRows.push({
        method: pay.method, amount: pay.amount, tendered: pay.tendered ?? null, reference: pay.reference ?? null,
        // Task 61 — the CREDIT row is the approved receivable (an Invoice + a
        // CreditApproval ledger row), confirmed at approval — never a
        // pending-verification method like card/momo transfers.
        status: pay.method === 'CREDIT' ? 'CONFIRMED' : requiresRef ? 'PENDING_VERIFICATION' : 'CONFIRMED',
      });
    }
    if (loyaltyRedeemAmount > 0) {
      paymentRows.push({ method: 'LOYALTY', amount: loyaltyRedeemAmount, tendered: null, reference: null, status: 'CONFIRMED' });
    }

    const paidTotal = paymentRows.reduce((s, p) => s + p.amount, 0);
    const changeDue = Math.max(0, paymentRows.reduce((s, p) => s + (p.tendered ? p.tendered - p.amount : 0), 0));
    if (paidTotal !== total) {
      throw new ApiError(400, 'PAYMENT_MISMATCH', `Payments (${paidTotal}) must equal the sale total (${total}).`);
    }

    // ---- Task 61 — PURCHASE CREDIT (physical shops) ----
    // Only admin gives approval on credits: the customer must carry a credit
    // account an admin set up (creditLimit > 0), the credit portion must fit
    // the limit AFTER everything already owed, and an admin unlocks THIS sale
    // with their own credentials — recorded forever on the CreditApproval
    // ledger with the invoice it raises (same INV- series as wholesale).
    const creditAmount = paymentRows.filter((p) => p.method === 'CREDIT').reduce((s, p) => s + p.amount, 0);
    let creditApprover: { id: string; name: string } | null = null;
    let creditDueDate: Date | null = null;
    if (creditAmount > 0) {
      if (offline) {
        throw new ApiError(400, 'CREDIT_OFFLINE', 'Credit sales need an admin approval online — finish this sale when the terminal is connected, or take payment another way.');
      }
      if (!customer) {
        throw new ApiError(400, 'CREDIT_CUSTOMER_REQUIRED', 'Attach the customer this credit is for before completing the sale.');
      }
      if (!input.credit?.approverEmail || !input.credit?.approverPassword) {
        throw new ApiError(400, 'CREDIT_APPROVAL_REQUIRED', 'An admin must approve this credit sale — enter the approver’s email and password.');
      }
      if (customer.creditLimit <= 0) {
        throw new ApiError(400, 'CREDIT_NOT_APPROVED', `${customer.name} has no credit account. An admin must set one up first (Purchase Credits — admin only).`);
      }
      const owed = await customerOutstanding(orgId, customer.id, tx);
      const available = customer.creditLimit - owed;
      if (creditAmount > available) {
        throw new ApiError(
          400,
          'CREDIT_LIMIT_EXCEEDED',
          `This sale exceeds ${customer.name}’s approved credit. Available: GH₵ ${(Math.max(0, available) / 100).toFixed(2)} of a GH₵ ${(customer.creditLimit / 100).toFixed(2)} limit (GH₵ ${(owed / 100).toFixed(2)} already owed). An admin can raise the limit in Purchase Credits.`
        );
      }
      const approver = await verifyCreditApprover(orgId, input.credit.approverEmail, input.credit.approverPassword);
      creditApprover = { id: approver.id, name: approver.name };
      const termsDays = customer.creditTermsDays > 0 ? customer.creditTermsDays : 30;
      creditDueDate = new Date(Date.now() + termsDays * 86_400_000);
    }
    // The money actually collected at the till — the credit portion is a
    // receivable, never drawer cash (cash-up already counts CASH/CARD/MOMO/
    // BANK rows only; paidTotal must stay honest the same way).
    const collectedTotal = paidTotal - creditAmount;

    // ---- Register session ----
    let registerSessionId = input.registerSessionId ?? null;
    if (registerSessionId) {
      const sess = await tx.registerSession.findFirst({
        where: {
          id: registerSessionId, status: 'OPEN', userId,
          register: { branchId, ...(sf ? { OR: [{ storefrontId: sf.id }, { storefrontId: null }] } : {}) },
        },
      });
      if (!sess) throw new ApiError(400, 'SESSION_INVALID', sf
        ? `No open register session for this cashier on ${sf.name}'s tills. Open one from the POS.`
        : 'No open register session for this cashier at this branch.');
    }

    // ---- Create the sale ----
    const code = await nextCode(tx, orgId, 'sale', 'RCP');
    const sale = await tx.sale.create({
      data: {
        orgId, branchId, storefrontId: sf?.id ?? null, registerSessionId, userId, code,
        // Task 67 — the receipt reads the moment the sale was MADE, not the
        // moment the offline queue drained. Safe: guards above, server-priced
        // amounts, idempotent clientRef — only the timestamp is client-declared.
        createdAt: soldAt ?? undefined,
        customerId: customer?.id ?? null,
        channel: 'RETAIL',
        status: 'COMPLETED',
        subtotal, discountTotal, taxTotal, total, paidTotal: collectedTotal, changeDue, costTotal,
        loyaltyPointsRedeemed: loyaltyRedeemPoints,
        note: input.note ?? null,
        clientRef: input.clientRef ?? null,
        source: offline ? 'OFFLINE' : 'ONLINE',
        lines: { create: lines.map((l) => ({
          productId: l.productId, variantId: l.variantId, productName: l.productName, sku: l.sku,
          qty: l.qty, unitPrice: l.unitPrice, discount: l.manualDiscount + l.promoDiscount,
          lineTotal: l.lineTotal, costPrice: l.costPrice, taxAmount: l.taxAmount,
        })) },
        payments: { create: paymentRows.map((p) => ({ ...p, recordedBy: userId })) },
      },
      include: { lines: true, payments: true },
    });

    // ---- Task 61 — the credit portion's receivable records ----
    // One transaction with the sale: the Invoice is the customer's AR
    // document (same INV- series as wholesale — one receivable subledger),
    // and the CreditApproval row records the admin who approved THIS credit
    // sale, for how much, and the due date agreed at the till. The AR journal
    // side already posted via postSaleJournal (CREDIT → AR); the repayment
    // clears it later from Purchase Credits.
    if (creditAmount > 0 && creditApprover && creditDueDate) {
      const invoiceNumber = await nextCode(tx, orgId, 'invoice', 'INV');
      const invoice = await tx.invoice.create({
        data: {
          orgId, customerId: customer!.id, saleId: sale.id, number: invoiceNumber,
          status: 'UNPAID', total: creditAmount, amountPaid: 0, dueDate: creditDueDate,
        },
      });
      // The Invoice↔Sale RELATION is declared on the SALE side (Sale.invoiceId,
      // unique — "set when sale placed on credit account"): the plain
      // saleId string above is the historical link, but every relation read
      // (sale detail, Purchase Credits origin, receipt reprints) resolves
      // through the FK — set it in the same transaction.
      await tx.sale.update({ where: { id: sale.id }, data: { invoiceId: invoice.id } });
      await tx.creditApproval.create({
        data: {
          orgId, customerId: customer!.id, saleId: sale.id, invoiceId: invoice.id,
          approverId: creditApprover.id, amount: creditAmount, dueDate: creditDueDate,
          note: input.credit?.note?.trim() || null,
        },
      });
      await tx.notification.create({
        data: {
          orgId,
          title: 'Credit sale approved at the till',
          body: `${code} — ${customer!.name} took GH₵ ${(creditAmount / 100).toFixed(2)} on credit (approved by ${creditApprover.name}). Invoice ${invoiceNumber} is due ${creditDueDate.toISOString().slice(0, 10)} — track it in Purchase Credits.`,
          type: 'INFO',
          event: 'CREDIT_SALE',
        },
      });
    }

    // ---- Central receipt printing ----
    // This shop has no thermal printer: the receipt is queued so the main
    // shop (or this shop once a printer connects) can print it from the
    // Receipt Print Center. Atomic with the sale.
    if (centralPrinting) {
      await tx.receiptQueueItem.create({
        data: { orgId, branchId, saleId: sale.id, storefrontId: sf!.id },
      });
    }

    // ---- Stock movements (FEFO batches; multi-location deduction) ----
    for (const line of lines) {
      const p = productMap.get(line.productId)!;
      if (!p.trackStock) continue;
      let remaining = line.qty;
      if (p.trackBatches) {
        // FEFO across branch locations
        for (const locId of locIds) {
          if (remaining <= 0) break;
          const allocs = await allocateBatchesFEFO(tx, line.productId, locId, remaining);
          for (const a of allocs) {
            if (remaining <= 0) break;
            const take = Math.min(a.qty, remaining);
            await applyStockMovement(tx, {
              orgId, productId: line.productId, variantId: line.variantId, locationId: locId, batchId: a.batchId,
              type: 'SALE', quantity: -take, refType: 'Sale', refId: sale.id, userId,
            });
            remaining -= take;
          }
        }
      }
      if (remaining > 0) {
        // Non-batch (or remainder) from locations with stock — shop locations
        // take priority over the branch-shared floor when selling in shop context.
        const bals = await tx.inventoryBalance.findMany({
          where: { productId: line.productId, variantId: line.variantId, locationId: { in: locIds }, quantity: { gt: 0 } },
          orderBy: { quantity: 'desc' },
        });
        if (shopLocIds) bals.sort((a, b) => (shopLocIds.has(b.locationId) ? 1 : 0) - (shopLocIds.has(a.locationId) ? 1 : 0));
        for (const b of bals) {
          if (remaining <= 0) break;
          const take = Math.min(b.quantity, remaining);
          await applyStockMovement(tx, {
            orgId, productId: line.productId, variantId: line.variantId, locationId: b.locationId,
            type: 'SALE', quantity: -take, refType: 'Sale', refId: sale.id, userId,
            allowNegative: offline, // offline sales may oversell; conflicts surface at sync review
          });
          remaining -= take;
        }
        if (remaining > 0 && !offline) {
          throw new ApiError(400, 'INSUFFICIENT_STOCK', `Insufficient stock for ${p.name}.`);
        }
      }
    }

    // ---- Offline oversell conflicts (recorded for manager review) ----
    if (offline && shortages.length > 0) {
      for (const s of shortages) {
        await tx.syncConflict.create({
          data: {
            orgId, branchId, userId,
            clientRef: input.clientRef ?? `${sale.id}:${s.productId}`,
            payload: JSON.stringify({ saleCode: code, productId: s.productId, product: s.productName, requested: s.requested, availableAtSync: s.available }),
            reason: 'OFFLINE_OVERSOLD',
            status: 'PENDING',
          },
        });
      }
      await tx.notification.create({
        data: {
          orgId, title: 'Offline sale oversold stock',
          body: `Offline sale ${code} exceeded available stock for ${shortages.length} item(s). Review in Offline & Sync.`,
          type: 'SYNC',
        },
      });
    }

    // ---- Register session totals ----
    if (registerSessionId) {
      const cash = paymentRows.filter((p) => p.method === 'CASH').reduce((s, p) => s + p.amount, 0);
      const card = paymentRows.filter((p) => p.method === 'CARD').reduce((s, p) => s + p.amount, 0);
      const momo = paymentRows.filter((p) => p.method === 'MOMO').reduce((s, p) => s + p.amount, 0);
      const bank = paymentRows.filter((p) => p.method === 'BANK').reduce((s, p) => s + p.amount, 0);
      await tx.registerSession.update({
        where: { id: registerSessionId },
        data: {
          cashTotal: { increment: cash - changeDue },
          cardTotal: { increment: card },
          momoTotal: { increment: momo },
          bankTotal: { increment: bank },
        },
      });
    }

    // ---- Loyalty earn ----
    let pointsEarned = 0;
    if (loyalty.enabled && customer && total > 0) {
      pointsEarned = Math.floor((total / 100) * (loyalty.earnPointsPerCedi ?? 1));
      if (pointsEarned > 0) {
        const account = customer.loyaltyAccount
          ? await tx.loyaltyAccount.update({ where: { id: customer.loyaltyAccount.id }, data: { pointsBalance: { increment: pointsEarned } }, include: { transactions: true } })
          : await tx.loyaltyAccount.create({ data: { customerId: customer.id, pointsBalance: pointsEarned } });
        await tx.loyaltyTransaction.create({
          data: { accountId: account.id, type: 'EARN', points: pointsEarned, saleId: sale.id, note: `Earned on ${code}`, createdBy: userId },
        });
        await postLoyaltyEarnJournal(tx, { orgId, saleId: sale.id, pointsValueMinor: pointsEarned * (loyalty.pointValueMinor ?? 5), userId });
      }
    }
    if (loyaltyRedeemPoints > 0 && customer?.loyaltyAccount) {
      await tx.loyaltyAccount.update({ where: { id: customer.loyaltyAccount.id }, data: { pointsBalance: { decrement: loyaltyRedeemPoints } } });
      await tx.loyaltyTransaction.create({
        data: { accountId: customer.loyaltyAccount.id, type: 'REDEEM', points: -loyaltyRedeemPoints, saleId: sale.id, note: `Redeemed on ${code}`, createdBy: userId },
      });
    }

    // ---- Double-entry accounting ----
    await postSaleJournal(tx, {
      orgId, saleId: sale.id, saleCode: code, userId,
      payments: paymentRows.map((p) => ({ method: p.method, amount: p.amount })),
      total, taxTotal, costTotal,
    });

    const saved = await tx.sale.findUnique({
      where: { id: sale.id },
      include: { lines: true, payments: true, branch: true, storefront: { select: { name: true, code: true } }, customer: true, user: { select: { name: true } }, invoice: { select: { number: true, total: true, dueDate: true } } },
    });
    return {
      replayed: false,
      sale: { ...saved, org: { name: org.name, receiptFooter: org.receiptFooter, currencySymbol: org.currencySymbol, taxInclusive: org.taxInclusive }, pointsEarned },
      queuedForCentralPrinting: centralPrinting,
      credit: creditAmount > 0 && saved?.invoice
        ? { invoiceNumber: saved.invoice.number, amount: creditAmount, dueDate: creditDueDate, approverName: creditApprover?.name ?? null }
        : null,
    };
  }, { timeout: 30000 });

  await audit({
    orgId, branchId, userId, action: 'sale.completed', entityType: 'Sale', entityId: result.sale.id,
    meta: {
      code: result.sale.code, total: result.sale.total, payments: input.payments.length, offline,
      storefront: sf?.name ?? null, centralPrinting,
      ...(result.credit
        ? { creditAmount: result.credit.amount, creditApprover: result.credit.approverName, creditInvoice: result.credit.invoiceNumber }
        : {}),
    },
  });

  // ---- Post-response: low/out-of-stock alerts through the configured methods
  // (in-app + optional SMTP email). Scheduled via after() so the till NEVER
  // waits on notification dispatch (not even the first SMTP attempt — the
  // hook runs after the checkout response has been sent). Runs after the sale
  // is durably committed; checkStockAlerts never throws, so a notification
  // failure can never affect the completed sale.
  after(() => checkStockAlerts(orgId, input.lines.map((l) => l.productId)));
  // Task 81 — the customer's receipt (SMS/email per the admin's automation
  // config) is enqueued post-commit, and a small queue tick delivers it
  // while the customer is still at the till. Never blocks the response.
  after(async () => {
    const saleId = result.sale?.id;
    if (!saleId) return;
    await queueSaleReceipt(orgId, saleId);
    await processCommsQueue({ orgId, max: 6 });
  });

  return result;
});
