// Repent Enterprise — admin HOMEPAGE CONTENT API (e-commerce Stage 7).
// Developed and Powered by KINGSTECH PLC.
//
// GET (ecommerce.catalog.view) — the current shop_home content.
// PUT (ecommerce.catalog.manage) — save the editor's fields. Every field is
//   optional-by-design: an empty field falls back to the storefront's built-in
//   copy, so the owner can clear content without breaking the page. Audit
//   action: ecommerce.homepage.updated (ecommerce.shop.settings style).
import { z } from 'zod';
import { route, validate, audit } from '@/lib/api';
import { SHOP_HOME_SETTING_KEY, getShopHomeContent, sanitizeHomeContentInput, saveShopHomeContent } from '@/lib/ecommerce/home-content';

const putSchema = z.object({
  heroTitle: z.string().trim().max(120).optional().nullable(),
  heroText: z.string().trim().max(400).optional().nullable(),
  announcement: z.string().trim().max(160).optional().nullable(),
  featuredTitle: z.string().trim().max(80).optional().nullable(),
});

export const GET = route({ permission: 'ecommerce.catalog.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  return getShopHomeContent(orgId);
});

export const PUT = route({ permission: 'ecommerce.catalog.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const raw = validate(putSchema, ctx.body);
  const content = sanitizeHomeContentInput(raw);
  const saved = await saveShopHomeContent(orgId, content);
  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'ecommerce.homepage.updated',
    entityType: 'Setting',
    entityId: SHOP_HOME_SETTING_KEY,
    meta: {
      heroTitle: saved.heroTitle ?? undefined,
      announcement: saved.announcement ?? undefined,
      cleared: Object.entries(saved).filter(([, v]) => v === null).map(([k]) => k),
    },
  });
  return saved;
});
