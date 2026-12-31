// Repent Enterprise — campaigns API (Task 81; Task 84 adds the newsletter
// pre-built audience): create/list coordinated SMS+email marketing campaigns.
// Consent-filtered by construction; costs are clearly-labelled ESTIMATES on
// the business's own provider accounts.
// Developed and Powered by KINGTECH PLC.
import { z } from 'zod';
import { route, validate, pagination, listResponse, audit, ApiError } from '@/lib/api';
import { db } from '@/lib/db';
import { defaultCampaignCopy, parseAudience, audienceLabel, CAMPAIGN_AUDIENCE_SOURCES } from '@/lib/comms/campaigns';
import { SMS_MAX_CHARS } from '@/lib/comms/types';

export const dynamic = 'force-dynamic';

const createSchema = z.object({
  name: z.string().trim().min(3).max(120),
  channel: z.enum(['SMS', 'EMAIL', 'BOTH']),
  /** Task 84 — the pre-built audiences, combined (1–3). */
  audienceSources: z.array(z.enum(CAMPAIGN_AUDIENCE_SOURCES)).min(1).max(3).optional(),
  /** Legacy singular field (Task 81) — still honoured, mapped onto the list. */
  audienceSource: z.enum(['CUSTOMERS', 'SHOP_CUSTOMERS', 'BOTH']).optional(),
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
    rows.map((r) => {
      const parsed = parseAudience(r.audience);
      return { ...r, audienceParsed: parsed, audienceLabel: audienceLabel(parsed) };
    }),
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

  // Task 84 — resolve the chosen pre-built audiences (the plural field wins;
  // the legacy singular maps onto the same list so old clients keep working).
  const sources = input.audienceSources
    ?? (input.audienceSource === 'SHOP_CUSTOMERS' ? ['SHOP_CUSTOMERS' as const]
      : input.audienceSource === 'BOTH' ? ['CUSTOMERS' as const, 'SHOP_CUSTOMERS' as const]
      : ['CUSTOMERS' as const]);
  // Honesty at creation: a subscribers-only campaign has no phone numbers to
  // text — refuse it up front instead of enqueueing nothing at send time.
  if (sources.length === 1 && sources[0] === 'SUBSCRIBERS' && input.channel === 'SMS') {
    throw new ApiError(400, 'AUDIENCE_NO_SMS', 'Newsletter subscribers have email addresses only. Choose the Email channel (or include customers), and they will receive the campaign by email.');
  }

  const row = await db.campaign.create({
    data: {
      orgId,
      name: input.name,
      channel: input.channel,
      status: 'DRAFT',
      audience: JSON.stringify({
        sources,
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
    meta: { name: input.name, channel: input.channel, sources },
  });
  return { id: row.id };
});
