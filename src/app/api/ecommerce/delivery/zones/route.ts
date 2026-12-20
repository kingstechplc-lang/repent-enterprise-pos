// Repent Enterprise — admin DELIVERY ZONES API (e-commerce Stage 6).
// Developed and Powered by KINGSTECH PLC.
//
// GET  (ecommerce.catalog.view)  /api/ecommerce/delivery/zones — every zone
//       of this org (active AND hidden), admin sort order first — the
//       management list. The checkout page reads only ACTIVE zones directly.
// POST (ecommerce.catalog.manage) — create a zone. Names are unique per org
//       (case-insensitively checked here; the DB @@unique backs it up).
//
// ZONES & RATES CONTRACT: the fee is integer pesewas (0 = free delivery),
//   server-validated, bounded to GH₵ 5,000.00 — the same never-floats rule as
//   every other money field. areas/etaText are DISPLAY-ONLY hints shown on
//   the checkout cards. Every write is audit-logged.
import { z } from 'zod';
import { db } from '@/lib/db';
import { route, validate, ApiError, audit } from '@/lib/api';

const MAX_FEE_PESEWAS = 500_000; // GH₵ 5,000.00 — a sane ceiling for a flat delivery rate

const postSchema = z.object({
  name: z.string().trim().min(2).max(80),
  fee: z.coerce.number().int().min(0).max(MAX_FEE_PESEWAS).default(0),
  etaText: z.string().trim().max(60).optional().nullable(),
  areas: z.string().trim().max(400).optional().default(''),
  active: z.boolean().default(true),
  sortOrder: z.coerce.number().int().min(-9999).max(9999).default(0),
});

export const GET = route({ permission: 'ecommerce.catalog.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const zones = await db.deliveryZone.findMany({
    where: { orgId },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    select: { id: true, name: true, areas: true, fee: true, etaText: true, active: true, sortOrder: true, createdAt: true },
  });
  return { items: zones };
});

export const POST = route({ permission: 'ecommerce.catalog.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const data = validate(postSchema, ctx.body);

  // Friendly case-insensitive duplicate check (the DB @@unique([orgId, name])
  // is the hard backstop — this keeps the error human).
  const clash = await db.deliveryZone.findFirst({
    where: { orgId, name: { equals: data.name, mode: 'insensitive' } },
    select: { id: true },
  });
  if (clash) {
    throw new ApiError(409, 'ZONE_NAME_TAKEN', `A delivery zone named “${data.name}” already exists — pick another name.`);
  }

  const zone = await db.deliveryZone.create({
    data: {
      orgId,
      name: data.name,
      fee: data.fee,
      etaText: data.etaText && data.etaText !== '' ? data.etaText : null,
      areas: data.areas ?? '',
      active: data.active,
      sortOrder: data.sortOrder,
    },
    select: { id: true, name: true, areas: true, fee: true, etaText: true, active: true, sortOrder: true },
  });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'ecommerce.delivery.zone_created',
    entityType: 'DeliveryZone',
    entityId: zone.id,
    meta: { name: zone.name, fee: zone.fee, active: zone.active, etaText: zone.etaText ?? undefined },
  });

  return zone;
});
