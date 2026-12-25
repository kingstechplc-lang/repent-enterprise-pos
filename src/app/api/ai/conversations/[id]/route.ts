// Repent Enterprise — AI conversation detail: message history, rename, delete.
// Strictly owned by the requesting user (org + user match) — nobody reads
// another user's assistant history.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';

async function loadOwned(orgId: string, userId: string, id: string) {
  const conversation = await db.aiConversation.findUnique({ where: { id } });
  if (!conversation || conversation.orgId !== orgId || conversation.userId !== userId) {
    throw new ApiError(404, 'NOT_FOUND', 'Conversation not found.');
  }
  return conversation;
}

const renameSchema = z.object({
  title: z.string().trim().min(1, 'Title cannot be empty.').max(80, 'Title is too long (max 80 characters).'),
});

export const GET = route({ permission: 'ai.use' }, async (ctx) => {
  const conversation = await loadOwned(ctx.user.orgId!, ctx.user.id, ctx.params.id);
  const messages = await db.aiMessage.findMany({
    where: { conversationId: conversation.id },
    orderBy: { createdAt: 'asc' },
    take: 200,
    select: { id: true, role: true, content: true, model: true, createdAt: true },
  });
  return {
    conversation: { id: conversation.id, title: conversation.title, createdAt: conversation.createdAt, updatedAt: conversation.updatedAt },
    messages,
  };
});

export const PATCH = route({ permission: 'ai.use' }, async (ctx) => {
  const conversation = await loadOwned(ctx.user.orgId!, ctx.user.id, ctx.params.id);
  const { title } = validate(renameSchema, ctx.body);
  const updated = await db.aiConversation.update({
    where: { id: conversation.id },
    data: { title },
  });
  return { id: updated.id, title: updated.title, updatedAt: updated.updatedAt };
});

export const DELETE = route({ permission: 'ai.use' }, async (ctx) => {
  const conversation = await loadOwned(ctx.user.orgId!, ctx.user.id, ctx.params.id);
  await db.aiConversation.delete({ where: { id: conversation.id } }); // messages cascade
  await audit({
    orgId: ctx.user.orgId, userId: ctx.user.id,
    action: 'ai.conversation.deleted',
    entityType: 'AiConversation',
    entityId: conversation.id,
  });
  return { id: conversation.id };
});
