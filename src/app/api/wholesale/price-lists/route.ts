// Repent Enterprise — wholesale price lists: list with rule/customer counts + creation.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit, listResponse } from '@/lib/api';
import { db } from '@/lib/db';

export const GET = route({ permission: 'wholesale.prices.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const rows = await db.priceList.findMany({
    where: { orgId, type: 'WHOLESALE' },
    orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
    include: { _count: { select: { rules: true, customers: true } } },
  });
  return listResponse(
    rows.map((pl) => ({
      id: pl.id,
      name: pl.name,
      type: pl.type,
      isDefault: pl.isDefault,
      description: pl.description,
      isActive: pl.isActive,
      ruleCount: pl._count.rules,
      customerCount: pl._count.customers,

    })),
    rows.length,
    1,
    rows.length,
  );
});

const createSchema = z.object({
  name: z.string().trim().min(1, 'Name is required.').max(120, 'Name must be at most 120 characters.'),
  type: z.enum(['WHOLESALE', 'RETAIL']).default('WHOLESALE'),
  description: z.string().trim().max(1000).nullish(),
  isDefault: z.boolean().optional(),
});

export const POST = route({ permission: 'wholesale.prices.manage' }, async (ctx) => {
  const input = validate(createSchema, ctx.body);
  const orgId = ctx.user.orgId!;
  const userId = ctx.user.id;

  const existing = await db.priceList.findFirst({ where: { orgId, name: input.name } });
  if (existing) throw new ApiError(409, 'NAME_EXISTS', `A price list named “${input.name}” already exists.`);

  const created = await db.$transaction(async (tx) => {
    if (input.isDefault) {
      await tx.priceList.updateMany({ where: { orgId, type: input.type, isDefault: true }, data: { isDefault: false } });
    }
    return tx.priceList.create({
      data: {
        orgId,
        name: input.name,
        type: input.type,
        description: input.description ?? null,
        isDefault: input.isDefault ?? false,
      },
    });
  });

  await audit({
    orgId, userId,
    action: 'wholesale.price_list.created',
    entityType: 'PriceList', entityId: created.id,
    meta: { name: created.name, type: created.type, isDefault: created.isDefault },
  });

  return { id: created.id, name: created.name, type: created.type, isDefault: created.isDefault };
});
