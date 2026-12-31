// Repent Enterprise — admin WEBSITE CONTENT: single page API (Task 83).
// Developed and Powered by KINGTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { updatePage, deletePage, listPages, POST_STATUSES } from '@/lib/site/content';

const patchSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  slug: z.string().trim().max(120).optional(),
  navLabel: z.string().trim().max(40).optional(),
  showInNav: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
  body: z.string().max(50_000).optional(),
  status: z.enum(POST_STATUSES).optional(),
});

export const PATCH = route({ permission: 'content.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const page = await updatePage(orgId, id, validate(patchSchema, ctx.body));
  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'site.page.updated',
    entityType: 'SitePage',
    entityId: id,
    meta: { title: page.title, slug: page.slug, status: page.status, showInNav: page.showInNav },
  });
  return page;
});

export const DELETE = route({ permission: 'content.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const target = (await listPages(orgId)).find((p) => p.id === id);
  if (!target) throw new ApiError(404, 'NOT_FOUND', 'That page no longer exists.');
  await deletePage(orgId, id);
  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'site.page.deleted',
    entityType: 'SitePage',
    entityId: id,
    meta: { title: target.title, slug: target.slug },
  });
  return { deleted: true };
});
