// Repent Enterprise — admin WEBSITE CONTENT: posts API (Task 83).
// Developed and Powered by KINGTECH PLC.
//
// GET  (content.view)   — all posts, any status; filters ?status= &type= &q=
// POST (content.manage) — create a post (blog article / announcement / guide).
// Validation + enum rules live in src/lib/site/content.ts (one owner module).
// Audit actions: site.post.created / site.post.updated / site.post.deleted.
import { z } from 'zod';
import { route, validate, audit } from '@/lib/api';
import { createPost, listPosts, POST_STATUSES, POST_TYPES } from '@/lib/site/content';

export const GET = route({ permission: 'content.view' }, async (ctx) => {
  const status = ctx.searchParams.get('status') ?? undefined;
  const type = ctx.searchParams.get('type') ?? undefined;
  const q = ctx.searchParams.get('q') ?? undefined;
  const items = await listPosts(ctx.user.orgId!, { status, type, q });
  return { items };
});

const createSchema = z.object({
  type: z.enum(POST_TYPES).optional(),
  title: z.string().trim().min(1).max(160),
  slug: z.string().trim().max(120).optional(),
  excerpt: z.string().max(400).optional(),
  body: z.string().max(50_000).optional(),
  coverImage: z.string().trim().max(500).nullish(),
  tags: z.string().max(200).optional(),
  authorName: z.string().trim().max(80).optional(),
  status: z.enum(POST_STATUSES).optional(),
  featured: z.boolean().optional(),
  publishedAt: z.string().max(40).nullish(), // ISO datetime — deeply validated in content.ts
});

export const POST = route({ permission: 'content.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const post = await createPost(orgId, validate(createSchema, ctx.body));
  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'site.post.created',
    entityType: 'SitePost',
    entityId: post.id,
    meta: { title: post.title, slug: post.slug, type: post.type, status: post.status },
  });
  return post;
});
