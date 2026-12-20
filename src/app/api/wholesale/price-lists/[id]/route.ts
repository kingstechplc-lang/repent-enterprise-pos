// Repent Enterprise — price list detail: rules editor (add / update / remove),
// meta updates, and customer assignments. Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import type { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

async function loadList(tx: Tx, orgId: string, id: string) {
  const list = await tx.priceList.findFirst({
    where: { id, orgId },
    include: {
      rules: {
        include: { product: { select: { id: true, name: true, sku: true, unit: true, wholesalePrice: true, retailPrice: true } } },
      },
      customers: { select: { id: true, name: true, businessName: true, code: true }, take: 50 },
      _count: { select: { customers: true } },
    },
  });
  if (!list) return null;
  return {
    id: list.id,
    name: list.name,
    type: list.type,
    isDefault: list.isDefault,
    description: list.description,
    isActive: list.isActive,

    customerCount: list._count.customers,
    rules: list.rules
      .map((r) => ({
        id: r.id,
        productId: r.productId,
        productName: r.product.name,
        sku: r.product.sku,
        unit: r.product.unit,
        minQty: r.minQty,
        unitPrice: r.unitPrice,
        productWholesalePrice: r.product.wholesalePrice,
        productRetailPrice: r.product.retailPrice,
      }))
      .sort((a, b) => (a.productName === b.productName ? a.minQty - b.minQty : a.productName.localeCompare(b.productName))),
    customers: list.customers.map((c) => ({ id: c.id, code: c.code, name: c.businessName || c.name })),
  };
}

export const GET = route({ permission: 'wholesale.prices.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const detail = await loadList(db, orgId, ctx.params.id);
  if (!detail) throw new ApiError(404, 'NOT_FOUND', 'Price list not found.');
  return detail;
});

const patchSchema = z.object({
  action: z.enum(['add_rule', 'update_rule', 'remove_rule']).optional(),
  // rule fields
  ruleId: z.string().min(1).optional(),
  productId: z.string().min(1).optional(),
  minQty: z.number().int('Minimum quantity must be a whole number.').min(1, 'Minimum quantity must be at least 1.').max(1_000_000).optional(),
  unitPrice: z.number().int('Price must be an integer amount of pesewas.').min(0, 'Price cannot be negative.').max(1_000_000_000).optional(),
  // meta fields
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(1000).nullish(),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

export const PATCH = route({ permission: 'wholesale.prices.manage' }, async (ctx) => {
  const input = validate(patchSchema, ctx.body);
  const orgId = ctx.user.orgId!;
  const userId = ctx.user.id;
  const id = ctx.params.id;

  const summary = await db.$transaction(async (tx) => {
    const list = await tx.priceList.findFirst({ where: { id, orgId } });
    if (!list) throw new ApiError(404, 'NOT_FOUND', 'Price list not found.');

    if (!input.action) {
      // ---- meta update ----
      const data: Record<string, unknown> = {};
      if (input.name !== undefined && input.name !== list.name) {
        const clash = await tx.priceList.findFirst({ where: { orgId, name: input.name, id: { not: id } } });
        if (clash) throw new ApiError(409, 'NAME_EXISTS', `A price list named “${input.name}” already exists.`);
        data.name = input.name;
      }
      if (input.description !== undefined) data.description = input.description ?? null;
      if (input.isActive !== undefined) data.isActive = input.isActive;
      if (input.isDefault !== undefined) {
        data.isDefault = input.isDefault;
        if (input.isDefault) {
          await tx.priceList.updateMany({ where: { orgId, type: list.type, isDefault: true, id: { not: id } }, data: { isDefault: false } });
        }
      }
      if (Object.keys(data).length === 0) return { kind: 'meta', changed: [] as string[] };
      await tx.priceList.update({ where: { id }, data });
      return { kind: 'meta', changed: Object.keys(data) };
    }

    switch (input.action) {
      case 'add_rule': {
        if (!input.productId || input.minQty === undefined || input.unitPrice === undefined) {
          throw new ApiError(400, 'VALIDATION_ERROR', 'add_rule requires productId, minQty and unitPrice.');
        }
        const product = await tx.product.findFirst({ where: { id: input.productId, orgId } });
        if (!product) throw new ApiError(400, 'PRODUCT_INVALID', 'Product not found.');
        const clash = await tx.priceRule.findFirst({
          where: { priceListId: id, productId: input.productId, minQty: input.minQty },
        });
        if (clash) throw new ApiError(409, 'RULE_EXISTS', `A rule for ${product.name} at min qty ${input.minQty} already exists in this list.`);
        const rule = await tx.priceRule.create({
          data: { priceListId: id, productId: input.productId, minQty: input.minQty, unitPrice: input.unitPrice },
        });
        return { kind: 'add_rule', ruleId: rule.id, product: product.name, minQty: input.minQty, unitPrice: input.unitPrice };
      }

      case 'update_rule': {
        if (!input.ruleId) throw new ApiError(400, 'VALIDATION_ERROR', 'update_rule requires ruleId.');
        const rule = await tx.priceRule.findFirst({ where: { id: input.ruleId, priceListId: id }, include: { product: true } });
        if (!rule) throw new ApiError(404, 'NOT_FOUND', 'Rule not found in this price list.');
        const data: Record<string, unknown> = {};
        if (input.minQty !== undefined && input.minQty !== rule.minQty) data.minQty = input.minQty;
        if (input.unitPrice !== undefined && input.unitPrice !== rule.unitPrice) data.unitPrice = input.unitPrice;
        if (data.minQty !== undefined) {
          const clash = await tx.priceRule.findFirst({
            where: { priceListId: id, productId: rule.productId, minQty: input.minQty!, id: { not: rule.id } },
          });
          if (clash) throw new ApiError(409, 'RULE_EXISTS', `A rule for ${rule.product.name} at min qty ${input.minQty} already exists.`);
        }
        if (Object.keys(data).length === 0) return { kind: 'update_rule', ruleId: rule.id, changed: [] as string[] };
        await tx.priceRule.update({ where: { id: rule.id }, data });
        return { kind: 'update_rule', ruleId: rule.id, changed: Object.keys(data) };
      }

      case 'remove_rule': {
        if (!input.ruleId) throw new ApiError(400, 'VALIDATION_ERROR', 'remove_rule requires ruleId.');
        const rule = await tx.priceRule.findFirst({ where: { id: input.ruleId, priceListId: id }, include: { product: true } });
        if (!rule) throw new ApiError(404, 'NOT_FOUND', 'Rule not found in this price list.');
        await tx.priceRule.delete({ where: { id: rule.id } });
        return { kind: 'remove_rule', ruleId: rule.id, product: rule.product.name, minQty: rule.minQty };
      }
    }
  });

  const AUDIT_ACTIONS: Record<string, string> = {
    meta: 'wholesale.price_list.updated',
    add_rule: 'wholesale.price_list.rule_added',
    update_rule: 'wholesale.price_list.rule_updated',
    remove_rule: 'wholesale.price_list.rule_removed',
  };
  await audit({
    orgId, userId,
    action: AUDIT_ACTIONS[summary.kind],
    entityType: 'PriceList', entityId: id,
    meta: summary as any,
  });

  const detail = await loadList(db, orgId, id);
  return { result: summary, priceList: detail };
});
