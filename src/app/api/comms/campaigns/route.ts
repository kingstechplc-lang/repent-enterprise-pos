// Repent Enterprise — campaigns API (Task 81): create/list coordinated
// SMS+email marketing campaigns. Consent-filtered by construction; costs are
// clearly-labelled ESTIMATES on the business's own provider accounts.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, pagination, listResponse, audit, ApiError } from '@/lib/api';
import { db } from '@/lib/db';
import { defaultCampaignCopy, parseAudience } from '@/lib/comms/campaigns';
import { SMS_MAX_CHARS } from '@/lib/comms/types';

export const dynamic = 'force-dynamic';

const createSchema = z.object({
  name: z.string().trim().min(3).max(120),
  channel: z.enum(['SMS', 'EMAIL', 'BOTH']),
  audienceSource: z.enum(['CUSTOMERS', 'SHOP_CUSTOMERS', 'BOTH']),
  groupId: z.string().trim().nullish(),
  smsBody: z.string().trim().max(SMS_MAX_CHARS).optional(),
  emailSubject: z.string().trim().max(200).optional(),
  emailBody: z.string().trim().max(8000).optional(),
});

export const GET = route({ permission: 'communication.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const { page, pageSize, take, skip } = pagination(ctx.searchParams, 20);
  const where = { orgId };
  const [rows, total] = await Promise.all([
    db.campaign.findMany({
      where, orderBy: { createdAt: 'desc' }, take, skip,
      select: {
        id: true, name: true, channel: true, status: true, audience: true,
        scheduledAt: true, queuedAt: true, sentAt: true, recipients: true, skipped: true,
        sentCount: true, failedCount: true, costEstimate: true, createdAt: true, approvedBy: true,
      },
    }),
    db.campaign.count({ where }),
  ]);
  return listResponse(
    rows.map((r) => ({ ...r, audienceParsed: parseAudience(r.audience) })),
    total, page, pageSize,
  );
});

export const POST = route({ permission: 'communication.create_campaign' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const input = validate(createSchema, ctx.body);

  const org = await db.organization.findUnique({ where: { id: orgId }, select: { name: true } });
  const defaults = defaultCampaignCopy(org?.name ?? 'Repent Enterprise');

  if (input.channel === 'SMS' && !input.smsBody) {
    throw new ApiError(400, 'MISSING_COPY', 'An SMS campaign needs its message body.');
  }
  if ((input.channel === 'EMAIL' || input.channel === 'BOTH') && (!input.emailBody || !input.emailSubject)) {
    throw new ApiError(400, 'MISSING_COPY', 'An email campaign needs both a subject and a body.');
  }

  const row = await db.campaign.create({
    data: {
      orgId,
      name: input.name,
      channel: input.channel,
      status: 'DRAFT',
      audience: JSON.stringify({
        source: input.audienceSource,
        groupId: input.groupId ?? null,
        consentOnly: true, // promotional consent enforcement is not optional
      }),
      smsBody: input.channel === 'EMAIL' ? null : (input.smsBody ?? defaults.smsBody),
      emailSubject: input.channel === 'SMS' ? null : (input.emailSubject ?? defaults.emailSubject),
      emailBody: input.channel === 'SMS' ? null : (input.emailBody ?? defaults.emailBody),
      createdBy: ctx.user.id,
    },
    select: { id: true },
  });
  await audit({
    orgId, userId: ctx.user.id, action: 'comms.campaign.created', entityType: 'Campaign', entityId: row.id,
    meta: { name: input.name, channel: input.channel, audienceSource: input.audienceSource },
  });
  return { id: row.id };
});
