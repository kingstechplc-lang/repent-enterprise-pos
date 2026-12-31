// Repent Enterprise — admin WEBSITE CONTENT: single subscriber API (Task 83).
// Developed and Powered by KINGTECH PLC.
//
// DELETE (content.manage) — remove a subscriber (GDPR-style erasure; opting
// out is normally the unsubscribe path, which only sets unsubscribedAt).
import { ApiError, route, audit } from '@/lib/api';
import { deleteSubscriber, listSubscribers } from '@/lib/site/content';

export const DELETE = route({ permission: 'content.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const target = (await listSubscribers(orgId)).find((s) => s.id === id);
  if (!target) throw new ApiError(404, 'NOT_FOUND', 'That subscriber no longer exists.');
  await deleteSubscriber(orgId, id);
  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'site.subscriber.deleted',
    entityType: 'SiteSubscriber',
    entityId: id,
    meta: { email: target.email },
  });
  return { deleted: true };
});
