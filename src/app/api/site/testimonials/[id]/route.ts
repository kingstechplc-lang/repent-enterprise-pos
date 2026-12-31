// Repent Enterprise — admin WEBSITE CONTENT: single testimonial API (Task 83).
// Developed and Powered by KINGTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { updateTestimonial, deleteTestimonial, listTestimonials } from '@/lib/site/content';

const patchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  area: z.string().trim().max(60).optional(),
  quote: z.string().trim().min(1).max(600).optional(),
  rating: z.number().int().min(1).max(5).optional(),
  sortOrder: z.number().int().optional(),
  isActive: z.boolean().optional(),
});

export const PATCH = route({ permission: 'content.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const t = await updateTestimonial(orgId, id, validate(patchSchema, ctx.body));
  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'site.testimonial.updated',
    entityType: 'SiteTestimonial',
    entityId: id,
    meta: { name: t.name, rating: t.rating, isActive: t.isActive },
  });
  return t;
});

export const DELETE = route({ permission: 'content.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const target = (await listTestimonials(orgId)).find((t) => t.id === id);
  if (!target) throw new ApiError(404, 'NOT_FOUND', 'That testimonial no longer exists.');
  await deleteTestimonial(orgId, id);
  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'site.testimonial.deleted',
    entityType: 'SiteTestimonial',
    entityId: id,
    meta: { name: target.name },
  });
  return { deleted: true };
});
