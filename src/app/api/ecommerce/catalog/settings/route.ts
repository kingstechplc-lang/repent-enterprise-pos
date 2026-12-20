// Repent Enterprise — online shop settings (admin).
// GET  (ecommerce.catalog.view):  current shop configuration state + SEO
//                                  readiness (domain connected?).
// PATCH (ecommerce.catalog.manage): enable/disable the public shop; Stage 7
//                                  also flips the reviews master switch here.
// Stored in the Setting row 'ecommerce' (JSON) — the established pattern.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { db } from '@/lib/db';
import { route, validate, audit } from '@/lib/api';
import { SHOP_SETTING_KEY, shopHost } from '@/lib/ecommerce/catalog';

export const GET = route({ permission: 'ecommerce.catalog.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const row = await db.setting.findUnique({ where: { orgId_key: { orgId, key: SHOP_SETTING_KEY } } });
  let enabled = false;
  let reviewsEnabled = false;
  if (row) {
    try {
      const v = JSON.parse(row.value);
      enabled = typeof v?.enabled === 'boolean' ? v.enabled : false;
      reviewsEnabled = typeof v?.reviewsEnabled === 'boolean' ? v.reviewsEnabled : false;
    } catch {
      enabled = false;
    }
  }
  return { enabled, reviewsEnabled, shopHostConfigured: !!shopHost() };
});

const patchSchema = z
  .object({
    enabled: z.boolean().optional(),
    // Stage 7 — the reviews master switch (PDP section + submit form render
    // only when on; OFF by default per the roadmap's "reviews if enabled").
    reviewsEnabled: z.boolean().optional(),
  })
  .refine((v) => v.enabled !== undefined || v.reviewsEnabled !== undefined, {
    message: 'Nothing to update.',
  });

export const PATCH = route({ permission: 'ecommerce.catalog.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const data = validate(patchSchema, ctx.body);

  // Load + merge into the stored row (future keys stay untouched).
  const existing = await db.setting.findUnique({ where: { orgId_key: { orgId, key: SHOP_SETTING_KEY } } });
  const base: Record<string, unknown> = existing
    ? (() => { try { const v = JSON.parse(existing.value); return v && typeof v === 'object' ? v : {}; } catch { return {}; } })()
    : {};
  const merged = {
    ...base,
    ...(data.enabled !== undefined ? { enabled: data.enabled } : {}),
    ...(data.reviewsEnabled !== undefined ? { reviewsEnabled: data.reviewsEnabled } : {}),
  };

  // Honest invariants: reviews can only be ON while the shop itself is ON —
  // a closed shop shows no review forms regardless of the sub-switch.
  if (merged.enabled === false) merged.reviewsEnabled = false;
  if (merged.reviewsEnabled === true && merged.enabled !== true) merged.reviewsEnabled = false;

  await db.setting.upsert({
    where: { orgId_key: { orgId, key: SHOP_SETTING_KEY } },
    update: { value: JSON.stringify(merged) },
    create: { orgId, key: SHOP_SETTING_KEY, value: JSON.stringify(merged) },
  });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'ecommerce.shop.settings.updated',
    entityType: 'Setting',
    entityId: SHOP_SETTING_KEY,
    meta: {
      enabled: merged.enabled,
      reviewsEnabled: merged.reviewsEnabled,
    },
  });

  return {
    enabled: merged.enabled === true,
    reviewsEnabled: merged.reviewsEnabled === true,
  };
});
