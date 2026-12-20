// Repent Enterprise — customer groups: list with customer counts, create.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, audit, listResponse, ApiError } from '@/lib/api';
import { db } from '@/lib/db';

export const GET = route({ permission: 'customers.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const [groups, counts] = await Promise.all([
    db.customerGroup.findMany({ where: { orgId }, orderBy: { name: 'asc' } }),
    db.customer.groupBy({
      by: ['customerGroupId'],
      where: { orgId, customerGroupId: { not: null } },
      _count: true,
    }),
  ]);
  const countMap = new Map(counts.map((c) => [c.customerGroupId!, c._count]));

  const items = groups.map((g) => ({
    id: g.id,
    name: g.name,
    discountBp: g.discountBp,
    description: g.description,
    customerCount: countMap.get(g.id) ?? 0,
  }));
  return listResponse(items, items.length, 1, Math.max(items.length, 1));
});

const createSchema = z.object({
  name: z.string().trim().min(2, 'Group name is required').max(120),
  discountBp: z.number().int().min(0, 'Discount cannot be negative').max(10000, 'Discount cannot exceed 100%').default(0),
  description: z.string().trim().max(500).nullish(),
});

export const POST = route({ permission: 'customers.manage' }, async (ctx) => {
  const input = validate(createSchema, ctx.body);
  const orgId = ctx.user.orgId!;

  const existing = await db.customerGroup.findFirst({ where: { orgId, name: input.name }, select: { id: true } });
  if (existing) throw new ApiError(409, 'CUSTOMER_GROUP_EXISTS', 'A customer group with this name already exists.');

  const group = await db.customerGroup.create({
    data: {
      orgId,
      name: input.name,
      discountBp: input.discountBp,
      description: input.description ?? null,
    },
  });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'customer_group.created',
    entityType: 'CustomerGroup',
    entityId: group.id,
    meta: { name: group.name, discountBp: group.discountBp },
  });

  return { ...group, customerCount: 0 };
});
