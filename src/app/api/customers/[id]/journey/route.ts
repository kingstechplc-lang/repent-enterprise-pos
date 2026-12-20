// Repent Enterprise — Mother & Baby customer journey (privacy-sensitive).
// Sensitive fields (expectedDeliveryDate, babyName, babyDob, babyGender) are
// visible only to users with customer_sensitive_data.view and every full
// access is audited. Journey stages are retail service stages — no medical
// claims. Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, audit, ApiError } from '@/lib/api';
import { db } from '@/lib/db';
import { hasPermission } from '@/lib/permissions';
import { JOURNEY_STAGES, JOURNEY_STAGE_LABELS } from '@/lib/types';

const SENSITIVE_JOURNEY_FIELDS = ['expectedDeliveryDate', 'babyName', 'babyDob', 'babyGender'] as const;
const BABY_GENDERS = ['girl', 'boy', 'undisclosed'] as const;

function parseInterests(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((i) => typeof i === 'string') : [];
  } catch {
    return [];
  }
}

function serializeJourney(j: {
  id: string; stage: string; expectedDeliveryDate: Date | null; babyName: string | null;
  babyDob: Date | null; babyGender: string | null; interests: string | null; notes: string | null;
  optedOut: boolean; enrolledAt: Date;
}, sensitiveOk: boolean) {
  return {
    id: j.id,
    stage: j.stage,
    expectedDeliveryDate: sensitiveOk ? j.expectedDeliveryDate : null,
    babyName: sensitiveOk ? j.babyName : null,
    babyDob: sensitiveOk ? j.babyDob : null,
    babyGender: sensitiveOk ? j.babyGender : null,
    interests: parseInterests(j.interests),
    notes: j.notes,
    optedOut: j.optedOut,
    enrolledAt: j.enrolledAt,
    hiddenFields: sensitiveOk ? [] : [...SENSITIVE_JOURNEY_FIELDS],
  };
}

export const GET = route({ permission: 'customers.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const sensitiveOk = hasPermission(ctx.user.permissions, ctx.user.isSuperAdmin, 'customer_sensitive_data.view');

  const customer = await db.customer.findFirst({
    where: { id: ctx.params.id, orgId },
    select: { id: true, name: true, code: true, phone: true, journey: true },
  });
  if (!customer) throw new ApiError(404, 'NOT_FOUND', 'Customer not found.');

  if (!customer.journey) {
    return { customer: { id: customer.id, name: customer.name, code: customer.code }, journey: null, events: [], canViewSensitive: sensitiveOk };
  }

  const events = await db.customerJourneyEvent.findMany({
    where: { customerId: customer.id },
    orderBy: { createdAt: 'desc' },
    take: 100,
    include: { user: { select: { name: true } } },
  });

  // Privacy: full sensitive visibility is audited every time it is exercised.
  if (sensitiveOk) {
    await audit({
      orgId,
      userId: ctx.user.id,
      action: 'sensitive_data.accessed',
      entityType: 'CustomerJourney',
      entityId: customer.journey.id,
      meta: { context: 'journey_detail', customerId: customer.id },
    });
  }

  return {
    customer: { id: customer.id, name: customer.name, code: customer.code },
    journey: serializeJourney(customer.journey, sensitiveOk),
    events: events.map((e) => ({
      id: e.id, eventType: e.eventType, stage: e.stage, note: e.note,
      createdAt: e.createdAt, createdBy: e.user?.name ?? null,
    })),
    canViewSensitive: sensitiveOk,
  };
});

const dateField = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
  z.union([z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid date'), z.null()]).optional()
);

const patchSchema = z.object({
  stage: z.enum(JOURNEY_STAGES).optional(),
  expectedDeliveryDate: dateField,
  babyName: z.string().trim().max(120).nullish(),
  babyDob: dateField,
  babyGender: z.enum(BABY_GENDERS).nullish(),
  interests: z.array(z.string().trim().min(1).max(40)).max(20, 'Too many interest tags').nullish(),
  notes: z.string().trim().max(2000).nullish(),
});

export const PATCH = route({ permission: 'journey.manage' }, async (ctx) => {
  const input = validate(patchSchema, ctx.body);
  const orgId = ctx.user.orgId!;
  const sensitiveOk = hasPermission(ctx.user.permissions, ctx.user.isSuperAdmin, 'customer_sensitive_data.view');

  const customer = await db.customer.findFirst({ where: { id: ctx.params.id, orgId }, select: { id: true, name: true, code: true } });
  if (!customer) throw new ApiError(404, 'NOT_FOUND', 'Customer not found.');

  const journey = await db.customerJourney.findUnique({ where: { customerId: customer.id } });
  if (!journey) {
    throw new ApiError(404, 'JOURNEY_NOT_FOUND', 'This customer is not enrolled in the journey. Enrollment requires explicit JOURNEY consent.');
  }

  // Baby/EDD fields are sensitive: writing them needs the sensitive-data permission.
  const sensitiveProvided = SENSITIVE_JOURNEY_FIELDS.some((f) => (ctx.body as Record<string, unknown>)?.[f] !== undefined);
  if (sensitiveProvided && !sensitiveOk) {
    throw new ApiError(403, 'SENSITIVE_FORBIDDEN', 'You do not have permission to edit sensitive journey data (expected delivery date, baby details).');
  }

  const data: Record<string, unknown> = { updatedBy: ctx.user.id };
  const changed: string[] = [];
  if (input.stage !== undefined) { data.stage = input.stage; changed.push('stage'); }
  if (ctx.body?.expectedDeliveryDate !== undefined) {
    data.expectedDeliveryDate = input.expectedDeliveryDate ? new Date(input.expectedDeliveryDate) : null;
    changed.push('expectedDeliveryDate');
  }
  if (ctx.body?.babyName !== undefined) { data.babyName = input.babyName ?? null; changed.push('babyName'); }
  if (ctx.body?.babyDob !== undefined) {
    data.babyDob = input.babyDob ? new Date(input.babyDob) : null;
    changed.push('babyDob');
  }
  if (ctx.body?.babyGender !== undefined) { data.babyGender = input.babyGender ?? null; changed.push('babyGender'); }
  if (ctx.body?.interests !== undefined) {
    data.interests = input.interests ? JSON.stringify(input.interests) : null;
    changed.push('interests');
  }
  if (ctx.body?.notes !== undefined) { data.notes = input.notes ?? null; changed.push('notes'); }

  const stageChanged = input.stage !== undefined && input.stage !== journey.stage;

  const updated = await db.$transaction(async (tx) => {
    const row = await tx.customerJourney.update({ where: { id: journey.id }, data });
    if (stageChanged) {
      await tx.customerJourneyEvent.create({
        data: {
          customerId: customer.id,
          eventType: 'STAGE_CHANGE',
          stage: input.stage!,
          note: `Stage changed from ${journey.stage} (${JOURNEY_STAGE_LABELS[journey.stage] ?? journey.stage}) to ${input.stage!} (${JOURNEY_STAGE_LABELS[input.stage!] ?? input.stage!})`,
          createdBy: ctx.user.id,
        },
      });
    }
    return row;
  });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'journey.updated',
    entityType: 'CustomerJourney',
    entityId: journey.id,
    meta: {
      customerId: customer.id,
      customerName: customer.name,
      changed,
      ...(stageChanged ? { oldStage: journey.stage, newStage: input.stage } : {}),
    },
  });

  return { journey: serializeJourney(updated, sensitiveOk), changed };
});

const optOutSchema = z.object({ action: z.literal('opt_out') });

export const POST = route({ permission: 'journey.manage' }, async (ctx) => {
  validate(optOutSchema, ctx.body);
  const orgId = ctx.user.orgId!;

  const customer = await db.customer.findFirst({ where: { id: ctx.params.id, orgId }, select: { id: true, name: true, code: true } });
  if (!customer) throw new ApiError(404, 'NOT_FOUND', 'Customer not found.');

  const journey = await db.customerJourney.findUnique({ where: { customerId: customer.id } });
  if (!journey) throw new ApiError(404, 'JOURNEY_NOT_FOUND', 'This customer is not enrolled in the journey.');

  const now = new Date();
  await db.$transaction(async (tx) => {
    await tx.customerJourney.update({ where: { id: journey.id }, data: { optedOut: true, updatedBy: ctx.user.id } });
    await tx.customerConsent.upsert({
      where: { customerId_type: { customerId: customer.id, type: 'JOURNEY' } },
      create: { customerId: customer.id, type: 'JOURNEY', granted: false, revokedAt: now },
      update: { granted: false, revokedAt: now },
    });
    await tx.customerJourneyEvent.create({
      data: {
        customerId: customer.id,
        eventType: 'OPT_OUT',
        stage: journey.stage,
        note: 'Customer opted out of the Mother & Baby customer journey; JOURNEY consent revoked',
        createdBy: ctx.user.id,
      },
    });
  });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'journey.updated',
    entityType: 'CustomerJourney',
    entityId: journey.id,
    meta: { customerId: customer.id, customerName: customer.name, action: 'opt_out' },
  });
  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'consent.changed',
    entityType: 'Customer',
    entityId: customer.id,
    meta: { customerId: customer.id, type: 'JOURNEY', granted: false, reason: 'journey opt-out' },
  });

  const sensitiveOk = hasPermission(ctx.user.permissions, ctx.user.isSuperAdmin, 'customer_sensitive_data.view');
  const fresh = await db.customerJourney.findUnique({ where: { customerId: customer.id } });
  return { journey: fresh ? serializeJourney(fresh, sensitiveOk) : null, optedOut: true };
});
