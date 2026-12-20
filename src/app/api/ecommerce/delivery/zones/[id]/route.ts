// Repent Enterprise — admin DELIVERY ZONE item API (e-commerce Stage 6).
// Developed and Powered by KINGSTECH PLC.
//
// PATCH  (ecommerce.catalog.manage) — partial update (name, fee, ETA text,
//        areas hint, active toggle, sort order). Same bounds as creation.
// DELETE (ecommerce.catalog.manage) — remove the zone. Orders keep their
//        snapshotted zone name + fee forever (the FK detaches with SetNull),
//        so no placed order's history ever changes.
import { z } from 'zod';
import { db } from '@/lib/db';
import { route, validate, ApiError, audit } from '@/lib/api';

const MAX_FEE_PESEWAS = 500_000; // GH₵ 5,000.00

const patchSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  fee: z.coerce.number().int().min(0).max(MAX_FEE_PESEWAS).optional(),
  etaText: z.string().trim().max(60).optional().nullable(),
  areas: z.string().trim().max(400).optional(),
  active: z.boolean().optional(),
  sortOrder: z.coerce.number().int().min(-9999).max(9999).optional(),
});

export const PATCH = route({ permission: 'ecommerce.catalog.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id ?? '';
  const input = validate(patchSchema, ctx.body);

  const existing = await db.deliveryZone.findFirst({ where: { id, orgId }, select: { id: true, name: true } });
  if (!existing) throw new ApiError(404, 'ZONE_NOT_FOUND', 'That delivery zone was not found.');

  if (input.name && input.name !== existing.name) {
    const clash = await db.deliveryZone.findFirst({
      where: { orgId, name: { equals: input.name, mode: 'insensitive' }, id: { not: id } },
      select: { id: true },
    });
    if (clash) {
      throw new ApiError(409, 'ZONE_NAME_TAKEN', `A delivery zone named “${input.name}” already exists — pick another name.`);
    }
  }

  const zone = await db.deliveryZone.update({
    where: { id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.fee !== undefined ? { fee: input.fee } : {}),
      ...(input.etaText !== undefined ? { etaText: input.etaText && input.etaText !== '' ? input.etaText : null } : {}),
      ...(input.areas !== undefined ? { areas: input.areas } : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
      ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
    },
    select: { id: true, name: true, areas: true, fee: true, etaText: true, active: true, sortOrder: true },
  });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'ecommerce.delivery.zone_updated',
    entityType: 'DeliveryZone',
    entityId: id,
    meta: {
      name: zone.name,
      fee: zone.fee,
      active: zone.active,
      changed: Object.keys(input).filter((k) => (input as Record<string, unknown>)[k] !== undefined),
    },
  });

  return zone;
});

export const DELETE = route({ permission: 'ecommerce.catalog.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id ?? '';

  const existing = await db.deliveryZone.findFirst({ where: { id, orgId }, select: { id: true, name: true } });
  if (!existing) throw new ApiError(404, 'ZONE_NOT_FOUND', 'That delivery zone was not found.');

  // Orders keep their snapshots (name + fee) — the FK simply detaches.
  await db.deliveryZone.delete({ where: { id } });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'ecommerce.delivery.zone_deleted',
    entityType: 'DeliveryZone',
    entityId: id,
    meta: { name: existing.name },
  });

  return { deleted: true, name: existing.name };
});
