// Repent Enterprise — admin WEBSITE CONTENT: FAQs API (Task 83).
// Developed and Powered by KINGTECH PLC.
//
// The landing page's FAQ accordion AND its JSON-LD FAQPage render these rows;
// an inactive row drops out of both (honest: nothing published is fabricated).
import { z } from 'zod';
import { route, validate, audit } from '@/lib/api';
import { createFaq, listFaqs } from '@/lib/site/content';

export const GET = route({ permission: 'content.view' }, async (ctx) => {
  const items = await listFaqs(ctx.user.orgId!);
  return { items };
});

const createSchema = z.object({
  question: z.string().trim().min(1).max(300),
  answer: z.string().trim().min(1).max(2000),
  sortOrder: z.number().int().optional(),
  isActive: z.boolean().optional(),
});

export const POST = route({ permission: 'content.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const faq = await createFaq(orgId, validate(createSchema, ctx.body));
  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'site.faq.created',
    entityType: 'SiteFaq',
    entityId: faq.id,
    meta: { question: faq.question, isActive: faq.isActive },
  });
  return faq;
});
