// Repent Enterprise — admin WEBSITE CONTENT: custom pages API (Task 83).
// Developed and Powered by KINGTECH PLC.
//
// GET  (content.view)   — all pages (any status).
// POST (content.manage) — create a page (About us, Careers, Delivery policy…).
// Audit actions: site.page.created / updated / deleted.
import { z } from 'zod';
import { route, validate, audit } from '@/lib/api';
import { createPage, listPages, POST_STATUSES } from '@/lib/site/content';

export const GET = route({ permission: 'content.view' }, async (ctx) => {
  const items = await listPages(ctx.user.orgId!);
  return { items };
});

const createSchema = z.object({
  title: z.string().trim().min(1).max(160),
  slug: z.string().trim().max(120).optional(),
  navLabel: z.string().trim().max(40).optional(),
  showInNav: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
  body: z.string().max(50_000).optional(),
  status: z.enum(POST_STATUSES).optional(),
});

export const POST = route({ permission: 'content.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const page = await createPage(orgId, validate(createSchema, ctx.body));
  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'site.page.created',
    entityType: 'SitePage',
    entityId: page.id,
    meta: { title: page.title, slug: page.slug, status: page.status, showInNav: page.showInNav },
  });
  return page;
});
