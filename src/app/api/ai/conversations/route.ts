// Repent Enterprise — AI conversation list & creation (per-user, org-scoped).
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate } from '@/lib/api';
import { db } from '@/lib/db';

const createSchema = z.object({
  title: z.string().trim().min(1).max(80).optional(),
});

export const GET = route({ permission: 'ai.use' }, async (ctx) => {
  const items = await db.aiConversation.findMany({
    where: { orgId: ctx.user.orgId!, userId: ctx.user.id },
    orderBy: { updatedAt: 'desc' },
    take: 50,
    select: { id: true, title: true, createdAt: true, updatedAt: true },
  });
  return { items, total: items.length };
});

export const POST = route({ permission: 'ai.use' }, async (ctx) => {
  const { title } = validate(createSchema, ctx.body);
  const conversation = await db.aiConversation.create({
    data: { orgId: ctx.user.orgId!, userId: ctx.user.id, title: title ?? 'New conversation' },
  });
  return { id: conversation.id, title: conversation.title, createdAt: conversation.createdAt, updatedAt: conversation.updatedAt };
});
