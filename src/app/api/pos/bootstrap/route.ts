// Repent Enterprise — POS bootstrap: catalog snapshot, payment methods, registers,
// promotions and loyalty config for the active branch. Cost prices are NOT exposed.
// Developed and Powered by KINGSTECH PLC.
import { route, resolveBranchScope, ApiError } from '@/lib/api';
import { db } from '@/lib/db';

export const GET = route({ permission: 'pos.access' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const branchId = resolveBranchScope(ctx.user, ctx.searchParams.get('branchId'));
  if (!branchId) throw new ApiError(400, 'BRANCH_REQUIRED', 'Select a branch to load the POS.');

  // POS category access: super admins and users with NO restrictions see the
  // full catalog; restricted users only see their entitled categories.
  const me = await db.user.findUnique({ where: { id: ctx.user.id }, include: { posCategories: { select: { id: true, name: true } } } });
  const allowedCategories = (!ctx.user.isSuperAdmin && me && me.posCategories.length > 0) ? me.posCategories : null;
  const allowedIds = new Set(allowedCategories?.map((c) => c.id) ?? []);

  const [products, org, categories, paymentMethods, registers, openSession, loyaltySetting, promos] = await Promise.all([
    db.product.findMany({
      where: { orgId, isActive: true, ...(allowedCategories ? { categoryId: { in: [...allowedIds] } } : {}) },
      include: { category: true, taxCategory: true, variants: { where: { isActive: true } } },
      orderBy: { name: 'asc' },
    }),
    db.organization.findUnique({ where: { id: orgId } }),
    db.category.findMany({ where: { orgId, isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
    db.paymentMethod.findMany({ where: { orgId, isActive: true }, orderBy: { sortOrder: 'asc' } }),
    db.register.findMany({ where: { orgId, branchId, isActive: true } }),
    db.registerSession.findFirst({
      where: { userId: ctx.user.id, status: 'OPEN', register: { branchId } },
      include: { register: true },
    }),
    db.setting.findUnique({ where: { orgId_key: { orgId, key: 'loyalty' } } }),
    db.promotion.findMany({ where: { orgId, isActive: true, OR: [{ branchId: null }, { branchId }] } }),
  ]);

  // Branch-wide stock per product (sales-floor locations of this branch)
  const balances = await db.inventoryBalance.findMany({
    where: { location: { branchId } },
    select: { productId: true, quantity: true },
  });
  const stockMap = new Map<string, number>();
  for (const b of balances) stockMap.set(b.productId, (stockMap.get(b.productId) ?? 0) + b.quantity);

  const now = new Date();
  const activePromos = promos.filter((p) => (!p.startsAt || p.startsAt <= now) && (!p.endsAt || p.endsAt >= now));
  // Promotions outside the cashier's category access can never match a visible
  // product — drop them so the POS badge/promo math stays honest.
  const visiblePromos = allowedCategories
    ? activePromos.filter((p) => p.scope === 'ALL'
      || (p.scope === 'CATEGORY' && p.categoryId && allowedIds.has(p.categoryId))
      || (p.scope === 'PRODUCT' && p.productId && products.some((pr) => pr.id === p.productId)))
    : activePromos;
  const visibleCategories = allowedCategories
    ? categories.filter((c) => allowedIds.has(c.id))
    : categories;

  return {
    org: {
      name: org?.name ?? 'Repent Enterprise',
      currencySymbol: org?.currencySymbol ?? 'GH₵',
      taxInclusive: org?.taxInclusive ?? true,
      receiptFooter: org?.receiptFooter ?? null,
    },
    products: products.map((p) => ({
      id: p.id,
      name: p.name,
      sku: p.sku,
      barcode: p.barcode,
      brand: p.brand,
      unit: p.unit,
      retailPrice: p.retailPrice,
      categoryId: p.categoryId,
      categoryName: p.category?.name ?? null,
      taxRateBp: p.taxCategory?.rateBp ?? 0,
      trackBatches: p.trackBatches,
      stock: stockMap.get(p.id) ?? 0,
      variants: p.variants.map((v) => ({ id: v.id, sku: v.sku, attributes: JSON.parse(v.attributes || '{}'), priceOverride: v.priceOverride })),
    })),
    categories: visibleCategories.map((c) => ({ id: c.id, name: c.name, parentId: c.parentId })),
    // Non-null when the cashier is restricted to specific categories — drives
    // the scope badge on the POS cart so they always know their entitlement.
    categoryScope: allowedCategories ? allowedCategories.map((c) => c.name) : null,
    paymentMethods: paymentMethods.map((m) => ({ id: m.id, name: m.name, type: m.type, requiresReference: m.requiresReference, allowOffline: m.allowOffline })),
    registers: registers.map((r) => ({ id: r.id, name: r.name })),
    activeRegisterSession: openSession
      ? { id: openSession.id, registerId: openSession.registerId, registerName: openSession.register.name, openingFloat: openSession.openingFloat, openedAt: openSession.openedAt }
      : null,
    loyalty: loyaltySetting ? JSON.parse(loyaltySetting.value) : { enabled: false, earnPointsPerCedi: 1, pointValueMinor: 5, minRedeemPoints: 100 },
    promotions: visiblePromos.map((p) => ({
      id: p.id, name: p.name, type: p.type, value: p.value, scope: p.scope, categoryId: p.categoryId, productId: p.productId, minQty: p.minQty,
    })),
  };
});
