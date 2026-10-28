// Repent Enterprise — customer consent ledger (JOURNEY | MARKETING | REMINDERS).
// Journey enrollment happens ONLY through explicit consent — never automatic.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, audit, ApiError } from '@/lib/api';
import { db } from '@/lib/db';
import { CONSENT_TYPES } from '@/lib/types';

const CONSENT_SOURCES = ['counter', 'phone', 'online'] as const;

async function loadConsents(customerId: string) {
  const rows = await db.customerConsent.findMany({ where: { customerId }, orderBy: { type: 'asc' } });
  return rows.map((c) => ({
    id: c.id, type: c.type, granted: c.granted, version: c.version,
    source: c.source, grantedAt: c.grantedAt, revokedAt: c.revokedAt,
  }));
}

export const GET = route({ permission: 'customers.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const customer = await db.customer.findFirst({ where: { id: ctx.params.id, orgId }, select: { id: true, name: true, code: true } });
  if (!customer) throw new ApiError(404, 'NOT_FOUND', 'Customer not found.');
  return { customer, consents: await loadConsents(customer.id) };
});

const setSchema = z.object({
  type: z.enum(CONSENT_TYPES),
  granted: z.boolean(),
  source: z.enum(CONSENT_SOURCES).optional(),
});

export const POST = route({ permission: 'customers.manage' }, async (ctx) => {
  const input = validate(setSchema, ctx.body);
  const orgId = ctx.user.orgId!;

  const customer = await db.customer.findFirst({ where: { id: ctx.params.id, orgId }, select: { id: true, name: true, code: true } });
  if (!customer) throw new ApiError(404, 'NOT_FOUND', 'Customer not found.');

  const now = new Date();
  const source = input.source ?? null;

  const consent = await db.$transaction(async (tx) => {
    const record = await tx.customerConsent.upsert({
      where: { customerId_type: { customerId: customer.id, type: input.type } },
      create: {
        customerId: customer.id,
        type: input.type,
        granted: input.granted,
        version: '1.0',
        source,
        grantedAt: input.granted ? now : null,
        revokedAt: input.granted ? null : now,
      },
      update: {
        granted: input.granted,
        ...(source ? { source } : {}),
        ...(input.granted ? { grantedAt: now, revokedAt: null } : { revokedAt: now }),
      },
    });

    await tx.customerJourneyEvent.create({
      data: {
        customerId: customer.id,
        eventType: 'CONSENT_CHANGE',
        note: `${input.type} consent ${input.granted ? 'granted' : 'revoked'}${source ? ` (source: ${source})` : ''}`,
        createdBy: ctx.user.id,
      },
    });

    // Journey enrollment is consent-driven only. Granting JOURNEY consent
    // enrolls the customer; revoking it flags the journey as opted out.
    if (input.type === 'JOURNEY') {
      if (input.granted) {
        const existing = await tx.customerJourney.findUnique({ where: { customerId: customer.id } });
        if (!existing) {
          await tx.customerJourney.create({
            data: { customerId: customer.id, stage: 'ANTENATAL', enrolledAt: now, updatedBy: ctx.user.id },
          });
          await tx.customerJourneyEvent.create({
            data: {
              customerId: customer.id,
              eventType: 'ENROLLED',
              stage: 'ANTENATAL',
              note: 'Enrolled in the Mother & Baby customer journey with explicit consent',
              createdBy: ctx.user.id,
            },
          });
        } else if (existing.optedOut) {
          await tx.customerJourney.update({ where: { id: existing.id }, data: { optedOut: false, updatedBy: ctx.user.id } });
          await tx.customerJourneyEvent.create({
            data: {
              customerId: customer.id,
              eventType: 'ENROLLED',
              stage: existing.stage,
              note: 'Re-enrolled after renewed explicit consent',
              createdBy: ctx.user.id,
            },
          });
        }
      } else {
        await tx.customerJourney.updateMany({ where: { customerId: customer.id }, data: { optedOut: true } });
      }
    }
    return record;
  });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'consent.changed',
    entityType: 'CustomerConsent',
    entityId: consent.id,
    meta: { customerId: customer.id, customerName: customer.name, type: input.type, granted: input.granted, source },
  });

  return { consent, consents: await loadConsents(customer.id) };
});
