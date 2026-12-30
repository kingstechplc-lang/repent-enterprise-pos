// Repent Enterprise — campaign approve/schedule (Task 81): the separation of
// duties the master prompt requires — a campaign creator cannot send;
// a separate approver (or the same person wearing the approve permission)
// marks the campaign reviewed and optionally schedules it. The daily comms
// cron fires SCHEDULED campaigns when their time arrives.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, audit, ApiError } from '@/lib/api';
import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';

const approveSchema = z.object({
  scheduledAt: z.string().datetime({ offset: true }).nullish(),
  cancel: z.boolean().optional(),
});

export const POST = route({ permission: 'communication.approve_campaign' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const input = validate(approveSchema, ctx.body);
  const row = await db.campaign.findUnique({ where: { id } });
  if (!row || row.orgId !== orgId) throw new ApiError(404, 'NOT_FOUND', 'Campaign not found.');

  if (input.cancel) {
    // Un-approve: back to DRAFT (or unschedule a SCHEDULED one).
    if (!['DRAFT', 'SCHEDULED'].includes(row.status)) {
      throw new ApiError(400, 'LOCKED', `Only DRAFT or SCHEDULED campaigns can be unscheduled (this one is ${row.status}).`);
    }
    await db.campaign.update({ where: { id }, data: { status: 'DRAFT', scheduledAt: null, approvedBy: null } });
    await audit({ orgId, userId: ctx.user.id, action: 'comms.campaign.unscheduled', entityType: 'Campaign', entityId: id });
    return { status: 'DRAFT' };
  }

  if (row.status !== 'DRAFT') {
    throw new ApiError(400, 'NOT_DRAFT', `Only DRAFT campaigns can be approved (this one is ${row.status}).`);
  }
  const scheduledAt = input.scheduledAt ? new Date(input.scheduledAt) : null;
  if (scheduledAt && Number.isNaN(scheduledAt.getTime())) {
    throw new ApiError(400, 'BAD_DATE', 'The scheduled time is not a valid date.');
  }
  const status = scheduledAt ? 'SCHEDULED' : 'DRAFT';
  await db.campaign.update({ where: { id }, data: { approvedBy: ctx.user.id, ...(scheduledAt ? { scheduledAt, status: 'SCHEDULED' } : {}) } });
  await audit({
    orgId, userId: ctx.user.id, action: 'comms.campaign.approved', entityType: 'Campaign', entityId: id,
    meta: { scheduledAt: scheduledAt?.toISOString() ?? null, status },
  });
  return { status, approved: true };
});
