// Repent Enterprise — update a storefront (shop): identity, categories, status.
// Deactivation is refused while active staff are still assigned to the shop
// (merge or reassign them first) and while register sessions are open.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';

const patchSchema = z.object({
  code: z.string().trim().min(2).max(24)
    .regex(/^[A-Z0-9-]+$/, 'Code must be UPPERCASE letters, numbers and dashes (e.g. TEP-PROV).').optional(),
  name: z.string().trim().min(2, 'Name must be at least 2 characters.').max(120).optional(),
  categoryIds: z.array(z.string()).max(200).optional(),
  isActive: z.boolean().optional(),
  receiptPrinting: z.enum(['DIRECT', 'CENTRAL']).optional(),
});

export const PATCH = route({ permission: 'storefronts.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const input = validate(patchSchema, ctx.body);

  const existing = await db.storefront.findUnique({
    where: { id: ctx.params.id },
    include: { branch: { select: { id: true, name: true } }, categories: { select: { id: true, name: true } } },
  });
  if (!existing || existing.orgId !== orgId) throw new ApiError(404, 'NOT_FOUND', 'Shop not found.');
  if (ctx.user.branchId && ctx.user.branchId !== existing.branchId) {
    throw new ApiError(403, 'BRANCH_FORBIDDEN', 'You can only manage shops within your own branch.');
  }

  // Category validation.
  let categoryIds: string[] | null = null;
  if (input.categoryIds) {
    if (input.categoryIds.length > 0) {
      const cats = await db.category.findMany({ where: { orgId, id: { in: input.categoryIds } }, select: { id: true } });
      if (cats.length !== [...new Set(input.categoryIds)].length) {
        throw new ApiError(400, 'CATEGORY_INVALID', 'One or more selected categories do not exist.');
      }
    }
    categoryIds = input.categoryIds;
  }

  // Deactivation guards — keep staff and tills out of limbo.
  if (input.isActive === false && existing.isActive) {
    const [activeStaff, openSessions] = await Promise.all([
      db.user.findMany({ where: { storefrontId: existing.id, isActive: true }, select: { name: true } }),
      db.registerSession.count({ where: { status: 'OPEN', register: { storefrontId: existing.id } } }),
    ]);
    if (activeStaff.length > 0) {
      throw new ApiError(400, 'STAFF_ASSIGNED', `Reassign or deactivate this shop's staff first: ${activeStaff.map((s) => s.name).join(', ')}.`);
    }
    if (openSessions > 0) {
      throw new ApiError(400, 'SESSIONS_OPEN', 'Close the open register session(s) on this shop\'s tills before deactivating it.');
    }
  }

  try {
    const updated = await db.$transaction(async (tx) => {
      const sf = await tx.storefront.update({
        where: { id: existing.id },
        data: {
          ...(input.name ? { name: input.name } : {}),
          ...(input.code ? { code: input.code } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          ...(input.receiptPrinting ? { receiptPrinting: input.receiptPrinting } : {}),
          ...(categoryIds !== null
            ? { categories: { set: categoryIds.map((id) => ({ id })) } }
            : {}),
        },
        include: { branch: { select: { name: true } }, categories: { select: { id: true, name: true } } },
      });
      return sf;
    });

    await audit({
      orgId, branchId: existing.branchId, userId: ctx.user.id,
      action: 'storefront.updated', entityType: 'Storefront', entityId: existing.id,
      meta: {
        from: { code: existing.code, name: existing.name, isActive: existing.isActive, categories: existing.categories.map((c) => c.name) },
        to: { code: updated.code, name: updated.name, isActive: updated.isActive, categories: updated.categories.map((c) => c.name) },
      },
    });

    return {
      id: updated.id, code: updated.code, name: updated.name, isActive: updated.isActive,
      receiptPrinting: updated.receiptPrinting,
      branchId: existing.branchId, branchName: existing.branch.name,
      categoryIds: updated.categories.map((c) => c.id),
      categoryNames: updated.categories.map((c) => c.name),
    };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ApiError(409, 'CODE_TAKEN', 'A shop with this code or name already exists on that branch.');
    }
    throw err;
  }
});
