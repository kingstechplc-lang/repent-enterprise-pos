// Repent Enterprise — admin WEBSITE CONTENT: single post API (Task 83).
// Developed and Powered by KINGTECH PLC.
//
// PATCH  (content.manage) — edit any subset of fields; a bare {status} PATCH
//   is the table's quick publish/unpublish, {featured} the pin toggle.
// DELETE (content.manage) — remove the post (owner-confirmed in the UI).
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { updatePost, deletePost, listPosts, POST_STATUSES, POST_TYPES } from '@/lib/site/content';

const patchSchema = z.object({
  type: z.enum(POST_TYPES).optional(),
  title: z.string().trim().min(1).max(160).optional(),
  slug: z.string().trim().max(120).optional(),
  excerpt: z.string().max(400).optional(),
  body: z.string().max(50_000).optional(),
  coverImage: z.string().trim().max(500).nullish(),
  tags: z.string().max(200).optional(),
  authorName: z.string().trim().max(80).optional(),
  status: z.enum(POST_STATUSES).optional(),
  featured: z.boolean().optional(),
  publishedAt: z.string().max(40).nullish(),
});

export const PATCH = route({ permission: 'content.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const input = validate(patchSchema, ctx.body);
  const post = await updatePost(orgId, id, input);
  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'site.post.updated',
    entityType: 'SitePost',
    entityId: id,
    meta: {
      title: post.title,
      status: post.status,
      ...(input.status !== undefined ? { statusChangedTo: input.status } : {}),
      ...(input.featured !== undefined ? { featured: input.featured } : {}),
    },
  });
  return post;
});

export const DELETE = route({ permission: 'content.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  // Name for the audit record before the row is gone.
  const target = (await listPosts(orgId)).find((p) => p.id === id);
  if (!target) throw new ApiError(404, 'NOT_FOUND', 'That post no longer exists.');
  await deletePost(orgId, id);
  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'site.post.deleted',
    entityType: 'SitePost',
    entityId: id,
    meta: { title: target.title, slug: target.slug },
  });
  return { deleted: true };
});
