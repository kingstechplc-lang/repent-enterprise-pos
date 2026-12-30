// Repent Enterprise — campaign send (Task 81): the point of no return. The
// campaign must be APPROVED first (communication.approve_campaign) — this
// route then resolves the LIVE consent-filtered audience and enqueues every
// message. Delivery reporting IS the message history (campaignId-linked).
// Developed and Powered by KINGSTECH PLC.
import { route, audit, ApiError } from '@/lib/api';
import { db } from '@/lib/db';
import { executeCampaignSend } from '@/lib/comms/campaigns';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export const POST = route({ permission: 'communication.send_campaign' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const row = await db.campaign.findUnique({ where: { id }, select: { orgId: true, approvedBy: true } });
  if (!row || row.orgId !== orgId) throw new ApiError(404, 'NOT_FOUND', 'Campaign not found.');
  if (!row.approvedBy) {
    throw new ApiError(400, 'NOT_APPROVED', 'A campaign must be approved (Communication → Campaigns → Approve) before it can be sent.');
  }
  const result = await executeCampaignSend(orgId, id, ctx.user.id);
  if (!result) throw new ApiError(400, 'LOCKED', 'This campaign is already sending or completed.');
  await audit({
    orgId, userId: ctx.user.id, action: 'comms.campaign.send_now', entityType: 'Campaign', entityId: id,
    meta: result as Record<string, unknown>,
  });
  return result;
});
