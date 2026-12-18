// Repent Enterprise — online shop settings (admin).
// GET  (ecommerce.catalog.view):  current shop configuration state + SEO
//                                  readiness (domain connected?).
// PATCH (ecommerce.catalog.manage): enable/disable the public shop.
// Stored in the Setting row 'ecommerce' (JSON) — the established pattern.
// Developed and Powered by KINGTECH PLC.
import { z } from 'zod';
import { db } from '@/lib/db';
import { route, validate, ApiError, audit } from '@/lib/api';
import { SHOP_SETTING_KEY, shopHost } from '@/lib/ecommerce/catalog';

export const GET = route({ permission: 'ecommerce.catalog.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const row = await db.setting.findUnique({ where: { orgId_key: { orgId, key: SHOP_SETTING_KEY } } });
  let enabled = false;
  if (row) {
    try {
      const v = JSON.parse(row.value);
      enabled = typeof v?.enabled === 'boolean' ? v.enabled : false;
    } catch {
      enabled = false;
    }
  }
  return { enabled, shopHostConfigured: !!shopHost() };
});

const patchSchema = z.object({
  enabled: z.boolean(),
});

export const PATCH = route({ permission: 'ecommerce.catalog.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const data = validate(patchSchema, ctx.body);

  // Load + merge into the stored row (future keys stay untouched).
  const existing = await db.setting.findUnique({ where: { orgId_key: { orgId, key: SHOP_SETTING_KEY } } });
  const base: Record<string, unknown> = existing
    ? (() => { try { const v = JSON.parse(existing.value); return v && typeof v === 'object' ? v : {}; } catch { return {}; } })()
    : {};
  const merged = { ...base, enabled: data.enabled };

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
    meta: { enabled: data.enabled },
  });

  return { enabled: data.enabled };
});
