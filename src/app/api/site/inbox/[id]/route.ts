// Repent Enterprise — admin WEBSITE CONTENT: single inbox message API (Task 83).
// Developed and Powered by KINGTECH PLC.
//
// PATCH  (content.manage) — mark READ / ARCHIVED / back to NEW.
// DELETE (content.manage) — remove a message after handling.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { updateMessageStatus, deleteMessage, listMessages, MESSAGE_STATUSES } from '@/lib/site/content';

const patchSchema = z.object({ status: z.enum(MESSAGE_STATUSES) });

export const PATCH = route({ permission: 'content.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const { status } = validate(patchSchema, ctx.body);
  const message = await updateMessageStatus(orgId, id, status);
  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'site.message.status',
    entityType: 'SiteMessage',
    entityId: id,
    meta: { status },
  });
  return message;
});

export const DELETE = route({ permission: 'content.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const target = (await listMessages(orgId)).find((m) => m.id === id);
  if (!target) throw new ApiError(404, 'NOT_FOUND', 'That message no longer exists.');
  await deleteMessage(orgId, id);
  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'site.message.deleted',
    entityType: 'SiteMessage',
    entityId: id,
    meta: { name: target.name, subject: target.subject },
  });
  return { deleted: true };
});
