// Repent Enterprise — notification delivery-methods configuration:
// per-event In-app / Email toggles + email recipients, read by everyone with
// notification access and edited by settings managers. Also reports the
// honest SMTP status (configured / not + the exact missing variables).
// Developed and Powered by KINGTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { smtpConfigured, smtpFromAddress } from '@/lib/email';
import { NOTIFICATION_EVENTS, EVENT_META, DEFAULT_METHODS, getNotifyConfig } from '@/lib/notifications';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// ---- GET: current config + SMTP status --------------------------------------
export const GET = route({ permission: 'notifications.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const [config, org] = await Promise.all([
    getNotifyConfig(orgId),
    db.organization.findUnique({ where: { id: orgId }, select: { email: true } }),
  ]);

  return {
    events: NOTIFICATION_EVENTS.map((ev) => ({
      key: ev,
      label: EVENT_META[ev].label,
      description: EVENT_META[ev].description,
      methods: config.events[ev],
      defaults: DEFAULT_METHODS[ev],
    })),
    emailRecipients: config.emailRecipients,
    smtp: {
      configured: smtpConfigured(),
      host: smtpConfigured() ? process.env.SMTP_HOST!.trim() : null,
      from: smtpConfigured() ? smtpFromAddress() : null,
      requiredVars: ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS'],
      missingVars: ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS'].filter((v) => !(process.env[v] && process.env[v]!.trim() !== '')),
    },
    orgEmail: org?.email ?? null,
  };
});

// ---- PATCH: update methods / recipients (settings managers) ------------------
const patchSchema = z.object({
  events: z
    .record(z.string(), z.object({ inApp: z.boolean(), email: z.boolean() }))
    .refine((rec) => Object.keys(rec).every((k) => (NOTIFICATION_EVENTS as readonly string[]).includes(k)), {
      message: `Unknown event key. Allowed: ${NOTIFICATION_EVENTS.join(', ')}.`,
    })
    .refine((rec) => Object.keys(rec).length > 0, { message: 'Empty events object.' })
    .optional(),
  emailRecipients: z.array(z.string().trim().toLowerCase()).max(20, 'At most 20 email recipients.').optional(),
});

export const PATCH = route({ permission: 'settings.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const data = validate(patchSchema, ctx.body);
  if (data.events === undefined && data.emailRecipients === undefined) {
    throw new ApiError(400, 'NOTHING_TO_UPDATE', 'Nothing to update.');
  }
  // Validate recipients as real addresses (stored normalized lowercase).
  if (data.emailRecipients) {
    const bad = data.emailRecipients.filter((a) => !EMAIL_RE.test(a));
    if (bad.length > 0) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'One or more email addresses are invalid.', {
        details: [{ path: 'emailRecipients', message: `Invalid: ${bad.slice(0, 5).join(', ')}` }],
      });
    }
  }

  // Load + merge into the stored 'notifications' row (preserving legacy
  // channel fields like smsProvider / digitalReceiptsEnabled untouched).
  const existing = await db.setting.findUnique({ where: { orgId_key: { orgId, key: 'notifications' } } });
  const base: Record<string, unknown> = existing
    ? (() => { try { const v = JSON.parse(existing.value); return v && typeof v === 'object' ? v : {}; } catch { return {}; } })()
    : {};
  const baseEvents: Record<string, { inApp: boolean; email: boolean }> =
    base.events && typeof base.events === 'object' ? (base.events as Record<string, { inApp: boolean; email: boolean }>) : {};
  const mergedEvents: Record<string, { inApp: boolean; email: boolean }> = { ...baseEvents };
  if (data.events) {
    for (const [ev, methods] of Object.entries(data.events)) {
      if ((NOTIFICATION_EVENTS as readonly string[]).includes(ev)) mergedEvents[ev] = { inApp: methods.inApp, email: methods.email };
    }
  }
  const merged: Record<string, unknown> = {
    ...base,
    ...(data.events !== undefined ? { events: mergedEvents } : {}),
    ...(data.emailRecipients !== undefined ? { emailRecipients: data.emailRecipients } : {}),
  };

  await db.setting.upsert({
    where: { orgId_key: { orgId, key: 'notifications' } },
    update: { value: JSON.stringify(merged) },
    create: { orgId, key: 'notifications', value: JSON.stringify(merged) },
  });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'notification.settings.updated',
    entityType: 'Setting',
    entityId: 'notifications',
    meta: {
      changed: [
        ...(data.events ? [`events:${Object.entries(data.events).map(([k, v]) => `${k}(inApp=${v.inApp},email=${v.email})`).join('; ')}`] : []),
        ...(data.emailRecipients !== undefined ? [`emailRecipients:${data.emailRecipients.length}`] : []),
      ],
    },
  });

  return { saved: true };
});
