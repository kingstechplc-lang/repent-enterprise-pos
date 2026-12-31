// Repent Enterprise — admin WEBSITE CONTENT: single FAQ API (Task 83).
// Developed and Powered by KINGTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { updateFaq, deleteFaq, listFaqs } from '@/lib/site/content';

const patchSchema = z.object({
  question: z.string().trim().min(1).max(300).optional(),
  answer: z.string().trim().min(1).max(2000).optional(),
  sortOrder: z.number().int().optional(),
  isActive: z.boolean().optional(),
});

export const PATCH = route({ permission: 'content.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const faq = await updateFaq(orgId, id, validate(patchSchema, ctx.body));
  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'site.faq.updated',
    entityType: 'SiteFaq',
    entityId: id,
    meta: { question: faq.question, isActive: faq.isActive },
  });
  return faq;
});

export const DELETE = route({ permission: 'content.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const target = (await listFaqs(orgId)).find((f) => f.id === id);
  if (!target) throw new ApiError(404, 'NOT_FOUND', 'That FAQ no longer exists.');
  await deleteFaq(orgId, id);
  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'site.faq.deleted',
    entityType: 'SiteFaq',
    entityId: id,
    meta: { question: target.question },
  });
  return { deleted: true };
});
