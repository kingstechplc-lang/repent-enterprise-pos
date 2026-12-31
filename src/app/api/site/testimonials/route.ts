// Repent Enterprise — admin WEBSITE CONTENT: testimonials API (Task 83).
// Developed and Powered by KINGTECH PLC.
//
// The landing page's "Kind words" section renders these rows (rating is the
// honest star count the owner records — 1–5, never fabricated).
import { z } from 'zod';
import { route, validate, audit } from '@/lib/api';
import { createTestimonial, listTestimonials } from '@/lib/site/content';

export const GET = route({ permission: 'content.view' }, async (ctx) => {
  const items = await listTestimonials(ctx.user.orgId!);
  return { items };
});

const createSchema = z.object({
  name: z.string().trim().min(1).max(80),
  area: z.string().trim().max(60).optional(),
  quote: z.string().trim().min(1).max(600),
  rating: z.number().int().min(1).max(5).optional(),
  sortOrder: z.number().int().optional(),
  isActive: z.boolean().optional(),
});

export const POST = route({ permission: 'content.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const t = await createTestimonial(orgId, validate(createSchema, ctx.body));
  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'site.testimonial.created',
    entityType: 'SiteTestimonial',
    entityId: t.id,
    meta: { name: t.name, rating: t.rating, isActive: t.isActive },
  });
  return t;
});
