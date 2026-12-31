// Repent Enterprise — campaign edit/delete (Task 81). PATCH is allowed while
// DRAFT or SCHEDULED (scheduling/cancelling go through the approve route);
// hard delete is DRAFT-only — sent history is the org's record.
// Task 84: the audience PATCH accepts the plural `audienceSources` list
// (legacy singular still honoured and merged).
// Developed and Powered by KINGTECH PLC.
import { z } from 'zod';
import { route, validate, audit, ApiError } from '@/lib/api';
import { db } from '@/lib/db';
import { parseAudience, CAMPAIGN_AUDIENCE_SOURCES } from '@/lib/comms/campaigns';
import { SMS_MAX_CHARS } from '@/lib/comms/types';

export const dynamic = 'force-dynamic';

const patchSchema = z.object({
  name: z.string().trim().min(3).max(120).optional(),
  audienceSources: z.array(z.enum(CAMPAIGN_AUDIENCE_SOURCES)).min(1).max(3).optional(),
  audienceSource: z.enum(['CUSTOMERS', 'SHOP_CUSTOMERS', 'BOTH']).optional(),
  groupId: z.string().trim().nullish(),
  smsBody: z.string().trim().max(SMS_MAX_CHARS).nullish(),
  emailSubject: z.string().trim().max(200).nullish(),
  emailBody: z.string().trim().max(8000).nullish(),
});

export const PATCH = route({ permission: 'communication.create_campaign' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const input = validate(patchSchema, ctx.body);
  const row = await db.campaign.findUnique({ where: { id } });
  if (!row || row.orgId !== orgId) throw new ApiError(404, 'NOT_FOUND', 'Campaign not found.');
  if (!['DRAFT', 'SCHEDULED'].includes(row.status)) {
    throw new ApiError(400, 'LOCKED', `Only DRAFT or SCHEDULED campaigns can be edited (this one is ${row.status}).`);
  }
  const audience = parseAudience(row.audience);
  // Task 84 — plural list wins; a legacy singular maps onto the same list;
  // neither field sent = the saved audience stays untouched.
  let sources = audience.sources;
  if (input.audienceSources) {
    sources = input.audienceSources;
  } else if (input.audienceSource) {
    sources = input.audienceSource === 'SHOP_CUSTOMERS'
      ? ['SHOP_CUSTOMERS']
      : input.audienceSource === 'BOTH'
        ? ['CUSTOMERS', 'SHOP_CUSTOMERS']
        : ['CUSTOMERS'];
  }
  await db.campaign.update({
    where: { id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.audienceSources !== undefined || input.audienceSource !== undefined || input.groupId !== undefined ? {
        audience: JSON.stringify({
          sources,
          groupId: input.groupId !== undefined ? (input.groupId || null) : audience.groupId,
          consentOnly: true,
        }),
      } : {}),
      ...(input.smsBody !== undefined ? { smsBody: input.smsBody || null } : {}),
      ...(input.emailSubject !== undefined ? { emailSubject: input.emailSubject || null } : {}),
      ...(input.emailBody !== undefined ? { emailBody: input.emailBody || null } : {}),
    },
  });
  await audit({
    orgId, userId: ctx.user.id, action: 'comms.campaign.updated', entityType: 'Campaign', entityId: id,
    meta: { changed: Object.keys(input).filter((k) => (input as Record<string, unknown>)[k] !== undefined) },
  });
  return { saved: true };
});

export const DELETE = route({ permission: 'communication.create_campaign' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const row = await db.campaign.findUnique({ where: { id } });
  if (!row || row.orgId !== orgId) throw new ApiError(404, 'NOT_FOUND', 'Campaign not found.');
  if (row.status !== 'DRAFT') {
    throw new ApiError(400, 'NOT_DRAFT', 'Only DRAFT campaigns can be deleted — a sent campaign is the org\'s delivery record. Cancel it instead if nothing has gone out.');
  }
  await db.campaign.delete({ where: { id } });
  await audit({
    orgId, userId: ctx.user.id, action: 'comms.campaign.deleted', entityType: 'Campaign', entityId: id,
    meta: { name: row.name },
  });
  return { deleted: true };
});
