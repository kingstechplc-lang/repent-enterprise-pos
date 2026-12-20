// Repent Enterprise — storefronts (shops): list with live performance stats + create.
// A storefront is a physical SHOP within a branch (e.g. Tepa Provisions Shop).
// Shop-bound staff only ever see their own shop here; branch managers see their
// branch's shops; super admins see (and manage) every shop.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';

export const GET = route({ permission: 'storefronts.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const sp = ctx.searchParams;
  const branchFilter = sp.get('branchId')?.trim() || null;
  const includeInactive = sp.get('includeInactive') === 'true';

  // Shop-bound users are locked to their own shop — regardless of parameters.
  const where: Prisma.StorefrontWhereInput = {
    orgId,
    ...(includeInactive ? {} : { isActive: true }),
    ...(ctx.user.storefrontId ? { id: ctx.user.storefrontId } : {}),
    ...(branchFilter ? { branchId: branchFilter } : {}),
  };

  const storefronts = await db.storefront.findMany({
    where,
    orderBy: [{ branch: { name: 'asc' } }, { name: 'asc' }],
    include: {
      branch: { select: { id: true, name: true } },
      categories: { select: { id: true, name: true }, orderBy: { name: 'asc' } },
      _count: { select: { users: { where: { isActive: true } }, locations: { where: { isActive: true } }, registers: { where: { isActive: true } } } },
    },
  });

  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const last30 = new Date(now.getTime() - 30 * 86400000);

  const [todayByShop, monthByShop, stockRows] = await Promise.all([
    db.sale.groupBy({
      by: ['storefrontId'],
      where: {
        orgId,
        status: { in: ['COMPLETED', 'PARTIALLY_RETURNED'] },
        createdAt: { gte: startOfDay },
        storefrontId: { not: null },
      },
      _sum: { total: true },
    }),
    db.sale.groupBy({
      by: ['storefrontId'],
      where: {
        orgId,
        status: { in: ['COMPLETED', 'PARTIALLY_RETURNED'] },
        createdAt: { gte: last30 },
        storefrontId: { not: null },
      },
      _sum: { total: true },
      _count: { _all: true },
    }),
    // Stock value per shop: on-hand quantity at the shop's locations × product cost
    db.inventoryBalance.findMany({
      where: { location: { storefrontId: { not: null }, orgId } },
      select: { quantity: true, location: { select: { storefrontId: true } }, product: { select: { costPrice: true } } },
    }),
  ]);

  const todayMap = new Map(todayByShop.map((r) => [r.storefrontId as string, r._sum.total ?? 0]));
  const monthMap = new Map(monthByShop.map((r) => [r.storefrontId as string, { total: r._sum.total ?? 0, count: r._count._all }]));
  const stockMap = new Map<string, number>();
  for (const row of stockRows) {
    const sfId = row.location.storefrontId as string;
    stockMap.set(sfId, (stockMap.get(sfId) ?? 0) + row.quantity * row.product.costPrice);
  }

  return {
    items: storefronts.map((sf) => ({
      id: sf.id,
      code: sf.code,
      name: sf.name,
      isActive: sf.isActive,
      receiptPrinting: sf.receiptPrinting,
      branchId: sf.branch.id,
      branchName: sf.branch.name,
      categoryIds: sf.categories.map((c) => c.id),
      categoryNames: sf.categories.map((c) => c.name),
      staffCount: sf._count.users,
      locationCount: sf._count.locations,
      registerCount: sf._count.registers,
      salesToday: todayMap.get(sf.id) ?? 0,
      sales30d: monthMap.get(sf.id)?.total ?? 0,
      transactions30d: monthMap.get(sf.id)?.count ?? 0,
      stockValue: stockMap.get(sf.id) ?? 0,
      createdAt: sf.createdAt,
    })),
    total: storefronts.length,
  };
});

const createSchema = z.object({
  branchId: z.string().min(1, 'A branch is required.'),
  code: z.string().trim().min(2, 'Code must be at least 2 characters.').max(24)
    .regex(/^[A-Z0-9-]+$/, 'Code must be UPPERCASE letters, numbers and dashes (e.g. TEP-PROV).'),
  name: z.string().trim().min(2, 'Name must be at least 2 characters.').max(120),
  categoryIds: z.array(z.string()).max(200).default([]),
  receiptPrinting: z.enum(['DIRECT', 'CENTRAL']).default('DIRECT'),
  provisionLocation: z.boolean().default(true),
  provisionRegister: z.boolean().default(true),
});

export const POST = route({ permission: 'storefronts.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const input = validate(createSchema, ctx.body);

  const branch = await db.branch.findFirst({ where: { id: input.branchId, orgId, isActive: true } });
  if (!branch) throw new ApiError(400, 'BRANCH_INVALID', 'The selected branch does not exist or is inactive.');
  if (ctx.user.branchId && ctx.user.branchId !== branch.id) {
    throw new ApiError(403, 'BRANCH_FORBIDDEN', 'You can only create shops within your own branch.');
  }

  // Categories must belong to this org.
  let categoryIds: string[] = [];
  if (input.categoryIds.length > 0) {
    const cats = await db.category.findMany({ where: { orgId, id: { in: input.categoryIds } }, select: { id: true } });
    if (cats.length !== [...new Set(input.categoryIds)].length) {
      throw new ApiError(400, 'CATEGORY_INVALID', 'One or more selected categories do not exist.');
    }
    categoryIds = cats.map((c) => c.id);
  }

  try {
    const storefront = await db.$transaction(async (tx) => {
      const sf = await tx.storefront.create({
        data: {
          orgId,
          branchId: branch.id,
          code: input.code,
          name: input.name,
          isActive: true,
          receiptPrinting: input.receiptPrinting,
          ...(categoryIds.length > 0 ? { categories: { connect: categoryIds.map((id) => ({ id })) } } : {}),
        },
      });
      // Auto-provision the shop's sales floor + till so stocking and POS work immediately.
      if (input.provisionLocation) {
        await tx.stockLocation.create({
          data: {
            orgId, branchId: branch.id, storefrontId: sf.id,
            code: `${input.code}-FLOOR`, name: `${input.name} — Sales Floor`, type: 'SALES_FLOOR', isActive: true,
          },
        });
      }
      if (input.provisionRegister) {
        await tx.register.create({
          data: { orgId, branchId: branch.id, storefrontId: sf.id, name: `${input.name} — Till 1`, isActive: true },
        });
      }
      return sf;
    });

    await audit({
      orgId, branchId: branch.id, userId: ctx.user.id,
      action: 'storefront.created', entityType: 'Storefront', entityId: storefront.id,
      meta: {
        code: storefront.code, name: storefront.name, branch: branch.name,
        categories: categoryIds.length, provisionedLocation: input.provisionLocation, provisionedRegister: input.provisionRegister,
      },
    });
    return { id: storefront.id, code: storefront.code, name: storefront.name };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ApiError(409, 'CODE_TAKEN', `A shop with code "${input.code}" or this name already exists on that branch.`);
    }
    throw err;
  }
});
