// Repent Enterprise — admin WEBSITE CONTENT: presentation settings API (Task 83).
// Developed and Powered by KINGTECH PLC.
//
// GET (content.view)   — the current site_content Setting row (announcement
//   strip, hero headline/subtitle, opening hours).
// PUT (content.manage) — save the editor's fields. Every field is
//   optional-by-design: an empty field falls back to the designed copy, so
//   the owner can clear overrides without breaking the page (the shop_home
//   pattern). Audit action: site.settings.updated.
import { z } from 'zod';
import { route, validate, audit } from '@/lib/api';
import { getSiteSettings, saveSiteSettings, sanitizeSiteSettingsInput, SITE_CONTENT_SETTING_KEY } from '@/lib/site/content';

const putSchema = z.object({
  announcement: z.string().trim().max(160).optional().nullable(),
  heroTitle: z.string().trim().max(120).optional().nullable(),
  heroSubtitle: z.string().trim().max(400).optional().nullable(),
  openingHours: z.string().trim().max(300).optional().nullable(),
});

export const GET = route({ permission: 'content.view' }, async (ctx) => {
  return getSiteSettings(ctx.user.orgId!);
});

export const PUT = route({ permission: 'content.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const content = sanitizeSiteSettingsInput(validate(putSchema, ctx.body));
  const saved = await saveSiteSettings(orgId, content);
  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'site.settings.updated',
    entityType: 'Setting',
    entityId: SITE_CONTENT_SETTING_KEY,
    meta: {
      announcement: saved.announcement ?? undefined,
      heroTitle: saved.heroTitle ?? undefined,
      cleared: Object.entries(saved).filter(([, v]) => v === null).map(([k]) => k),
    },
  });
  return saved;
});
