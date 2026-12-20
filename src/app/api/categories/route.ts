// Repent Enterprise — product categories: flat ordered list (with parent info) + create.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';

/** Trimmed optional string: '' normalizes to null. */
const optStr = (max: number) =>
  z.preprocess((v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v), z.string().max(max, `Must be at most ${max} characters.`).nullish());

export const GET = route({ permission: 'products.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const rows = await db.category.findMany({
    where: { orgId },
    include: { parent: { select: { id: true, name: true } }, _count: { select: { products: true, children: true } } },
  });

  const byParent = new Map<string, typeof rows>();
  const tops: typeof rows = [];
  for (const c of rows) {
    if (c.parentId) {
      const list = byParent.get(c.parentId) ?? [];
      list.push(c);
      byParent.set(c.parentId, list);
    } else {
      tops.push(c);
    }
  }
  const bySort = (a: { sortOrder: number; name: string }, b: { sortOrder: number; name: string }) =>
    a.sortOrder - b.sortOrder || a.name.localeCompare(b.name);
  tops.sort(bySort);

  // Flat ordered list: each parent immediately followed by its children ("Parent › Sub" trees).
  const items: unknown[] = [];
  for (const parent of tops) {
    items.push({
      id: parent.id,
      name: parent.name,
      description: parent.description,
      parentId: null,
      parentName: null,
      isActive: parent.isActive,
      sortOrder: parent.sortOrder,
      productCount: parent._count.products,
      childCount: parent._count.children,
    });
    const children = (byParent.get(parent.id) ?? []).sort(bySort);
    for (const child of children) {
      items.push({
        id: child.id,
        name: child.name,
        description: child.description,
        parentId: child.parentId,
        parentName: child.parent?.name ?? null,
        isActive: child.isActive,
        sortOrder: child.sortOrder,
        productCount: child._count.products,
        childCount: 0,
      });
    }
  }
  return { items };
});

export const POST = route({ permission: 'categories.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const schema = z.object({
    name: z.string().trim().min(1, 'Name is required.').max(100, 'Name must be at most 100 characters.'),
    parentId: z.string().nullish(),
    description: optStr(500),
  });
  const input = validate(schema, ctx.body);

  // Validate parent: must belong to this org and be top-level (two-level catalog tree).
  if (input.parentId) {
    const parent = await db.category.findUnique({ where: { id: input.parentId } });
    if (!parent || parent.orgId !== orgId) throw new ApiError(400, 'INVALID_PARENT', 'Selected parent category was not found.');
    if (parent.parentId) throw new ApiError(400, 'INVALID_PARENT', 'Categories support two levels — subcategories can only sit under a top-level category.');
  }

  // Name must be unique within the same parent (SQLite treats NULLs as distinct in unique
  // indexes, so top-level duplicates are checked explicitly here; nested ones also surface P2002).
  const duplicate = await db.category.findFirst({
    where: { orgId, name: input.name, parentId: input.parentId ?? null },
  });
  if (duplicate) {
    throw new ApiError(409, 'DUPLICATE', `A category named "${input.name}" already exists${input.parentId ? ' under this parent' : ''}.`);
  }

  // Place after the last sibling.
  const lastSibling = await db.category.findFirst({
    where: { orgId, parentId: input.parentId ?? null },
    orderBy: { sortOrder: 'desc' },
    select: { sortOrder: true },
  });

  try {
    const created = await db.category.create({
      data: {
        orgId,
        parentId: input.parentId ?? null,
        name: input.name,
        description: input.description ?? null,
        sortOrder: (lastSibling?.sortOrder ?? -1) + 1,
      },
    });
    await audit({
      orgId, userId: ctx.user.id, action: 'category.created', entityType: 'Category', entityId: created.id,
      meta: { name: created.name, parentId: created.parentId },
    });
    return { id: created.id, name: created.name };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ApiError(409, 'DUPLICATE', `A category named "${input.name}" already exists${input.parentId ? ' under this parent' : ''}.`);
    }
    throw err;
  }
});
