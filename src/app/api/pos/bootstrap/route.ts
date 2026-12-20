// Repent Enterprise — POS bootstrap: catalog snapshot, payment methods, registers,
// promotions and loyalty config for the active branch AND shop (storefront).
// Cost prices are NOT exposed. Shop-bound cashiers (or managers viewing a shop)
// get: the shop's category catalog, stock from the shop's locations + the
// branch-shared floor, and the shop's tills only.
// Developed and Powered by KINGSTECH PLC.
import { route, resolveBranchScope, ApiError } from '@/lib/api';
import { db } from '@/lib/db';
import { resolveStorefront } from '@/lib/storefront';
import { categoryClosure } from '@/lib/categories';

export const GET = route({ permission: 'pos.access' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const branchId = resolveBranchScope(ctx.user, ctx.searchParams.get('branchId'));
  if (!branchId) throw new ApiError(400, 'BRANCH_REQUIRED', 'Select a branch to load the POS.');

  // Shop (storefront) scope: forced for shop-bound cashiers, optional for managers.
  const sf = await resolveStorefront(ctx.user, branchId, ctx.searchParams.get('storefrontId'));

  // Category access = storefront categories ∩ user POS category entitlement.
  // Empty storefront category list = the shop sells EVERYTHING (default).
  const [me, sfCategories] = await Promise.all([
    db.user.findUnique({ where: { id: ctx.user.id }, include: { posCategories: { select: { id: true, name: true } } } }),
    sf ? db.storefront.findUnique({ where: { id: sf.id }, include: { categories: { select: { id: true, name: true } } } }) : Promise.resolve(null),
  ]);
  const userCats = (!ctx.user.isSuperAdmin && me && me.posCategories.length > 0) ? me.posCategories : null;
  const shopCats = sfCategories && sfCategories.categories.length > 0 ? sfCategories.categories : null;
  const shopIds = new Set(shopCats?.map((c) => c.id) ?? []);
  const allowedCategories: { id: string; name: string }[] | null = (userCats && shopCats)
    ? userCats.filter((c) => shopIds.has(c.id))
    : userCats ?? shopCats;

  // Category grants are SUBTREE grants: a shop/user entitled to "Provisions"
  // sells every product filed under Provisions' children too. Products are
  // usually filed under leaf categories, so the closure is essential — without
  // it the catalog (and every chip/entitlement check built on it) comes back empty.
  const categories = await db.category.findMany({
    where: { orgId, isActive: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    select: { id: true, name: true, parentId: true },
  });
  const grantedIds = allowedCategories ? [...new Set(allowedCategories.map((c) => c.id))] : null;
  const allowedIds = grantedIds ? categoryClosure(categories, grantedIds) : null;

  const [products, org, paymentMethods, registersAll, openSession, loyaltySetting, promos] = await Promise.all([
    db.product.findMany({
      where: { orgId, isActive: true, ...(allowedIds ? { categoryId: { in: [...allowedIds] } } : {}) },
      include: { category: true, taxCategory: true, variants: { where: { isActive: true } } },
      orderBy: { name: 'asc' },
    }),
    db.organization.findUnique({ where: { id: orgId } }),
    db.paymentMethod.findMany({ where: { orgId, isActive: true }, orderBy: { sortOrder: 'asc' } }),
    // Shop context: the shop's own tills; fall back to the branch's shared tills
    // when the shop has none configured yet.
    sf
      ? db.register.findMany({ where: { orgId, branchId, isActive: true, storefrontId: sf.id } })
      : null,
    db.registerSession.findFirst({
      where: {
        userId: ctx.user.id, status: 'OPEN', register: {
          branchId,
          ...(sf ? { OR: [{ storefrontId: sf.id }, { storefrontId: null }] } : {}),
        },
      },
      include: { register: true },
    }),
    db.setting.findUnique({ where: { orgId_key: { orgId, key: 'loyalty' } } }),
    db.promotion.findMany({ where: { orgId, isActive: true, OR: [{ branchId: null }, { branchId }] } }),
  ]);

  let registers = registersAll ?? [];
  if (sf && registers.length === 0) {
    registers = await db.register.findMany({ where: { orgId, branchId, isActive: true, storefrontId: null } });
  }
  if (!sf) {
    registers = await db.register.findMany({ where: { orgId, branchId, isActive: true } });
  }

  // Stock per product. Shop context = the shop's locations PLUS the branch's
  // shared floor (storefrontId null) — day-one stock stays sellable while stock
  // is progressively moved into the individual shops. Other shops' locations are
  // NEVER included.
  const balances = await db.inventoryBalance.findMany({
    where: {
      location: sf
        ? { branchId, isActive: true, OR: [{ storefrontId: sf.id }, { storefrontId: null }] }
        : { branchId, isActive: true },
    },
    select: { productId: true, quantity: true },
  });
  const stockMap = new Map<string, number>();
  for (const b of balances) stockMap.set(b.productId, (stockMap.get(b.productId) ?? 0) + b.quantity);

  const now = new Date();
  const activePromos = promos.filter((p) => (!p.startsAt || p.startsAt <= now) && (!p.endsAt || p.endsAt >= now));
  // Promotions outside the visible catalog can never match a visible product —
  // drop them so the POS badge/promo math stays honest. (allowedIds is already
  // the subtree closure, so a promo on any category of the shop's tree passes.)
  const visiblePromos = allowedIds
    ? activePromos.filter((p) => p.scope === 'ALL'
      || (p.scope === 'CATEGORY' && p.categoryId && allowedIds.has(p.categoryId))
      || (p.scope === 'PRODUCT' && p.productId && products.some((pr) => pr.id === p.productId)))
    : activePromos;
  const visibleCategories = allowedIds
    ? categories.filter((c) => allowedIds.has(c.id))
    : categories;

  return {
    org: {
      name: org?.name ?? 'Repent Enterprise',
      currencySymbol: org?.currencySymbol ?? 'GH₵',
      taxInclusive: org?.taxInclusive ?? true,
      receiptFooter: org?.receiptFooter ?? null,
    },
    // The shop this POS session is operating (null = whole-branch POS).
    storefront: sf ? { id: sf.id, name: sf.name, code: sf.code } : null,
    products: products.map((p) => ({
      id: p.id,
      name: p.name,
      sku: p.sku,
      barcode: p.barcode,
      brand: p.brand,
      unit: p.unit,
      retailPrice: p.retailPrice,
      imageUrl: p.imageUrl,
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
