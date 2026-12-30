// Repent Enterprise — automation config (Task 81): the customer-facing
// automated events (sales receipts, payment confirmations, credit reminders,
// birthdays, expiring-stock alerts, order-lifecycle email) + the order
// lifecycle SMS/email view. All OFF by default — the owner opts in per
// event. Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, audit } from '@/lib/api';
import { getAutomationConfig, saveAutomationConfig, sanitizeAutomation, DEFAULT_AUTOMATION } from '@/lib/comms/events';
import { getCustomerSmsConfig, CUSTOMER_SMS_EVENTS, CUSTOMER_SMS_EVENT_LABELS } from '@/lib/ecommerce/order-sms';

export const dynamic = 'force-dynamic';

const patchSchema = z.object({
  salesReceipt: z.object({ sms: z.boolean(), email: z.boolean() }).optional(),
  paymentConfirmation: z.object({ sms: z.boolean(), email: z.boolean() }).optional(),
  creditReminders: z.object({ sms: z.boolean(), email: z.boolean(), upcomingDays: z.number().int().min(1).max(30), gapDays: z.number().int().min(1).max(90) }).optional(),
  birthdays: z.object({ sms: z.boolean(), email: z.boolean() }).optional(),
  orderEmail: z.object({ enabled: z.boolean(), events: z.record(z.string(), z.boolean()).optional() }).optional(),
  expiring: z.object({ enabled: z.boolean(), days: z.number().int().min(1).max(90) }).optional(),
  costPerSmsMinor: z.number().int().min(0).max(100000).optional(),
});

/** GET — the full automation picture (readable by communication viewers). */
export const GET = route({ permission: 'communication.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const [cfg, customerSms] = await Promise.all([
    getAutomationConfig(orgId),
    getCustomerSmsConfig(orgId),
  ]);
  return {
    automation: cfg,
    defaults: DEFAULT_AUTOMATION,
    orderLifecycle: {
      smsEnabled: customerSms.enabled,
      emailEnabled: customerSms.emailEnabled,
      events: CUSTOMER_SMS_EVENTS.map((ev) => ({
        key: ev,
        label: CUSTOMER_SMS_EVENT_LABELS[ev],
        sms: customerSms.events[ev],
        email: customerSms.emailEvents[ev],
      })),
      // The order-lifecycle toggles are edited via the existing
      // /api/notifications/config customerSms object (one config, no split).
      editVia: '/api/notifications/config',
    },
    notes: {
      birthdays: 'Birthday greetings are sent once per customer per birthday and ONLY to customers with MARKETING consent on file.',
      creditReminders: `Upcoming reminders fire when an invoice is due within the configured window; overdue reminders repeat at most every gap-days per customer.`,
      costs: 'Cost figures everywhere in Communication are ESTIMATES at the configured rate — the provider bills the business account directly.',
    },
  };
});

/** PATCH — update the automation config (automation managers only). */
export const PATCH = route({ permission: 'communication.manage_automation' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const input = validate(patchSchema, ctx.body);
  const current = await getAutomationConfig(orgId);
  const merged = sanitizeAutomation({
    ...current,
    ...(input.salesReceipt !== undefined ? { salesReceipt: input.salesReceipt } : {}),
    ...(input.paymentConfirmation !== undefined ? { paymentConfirmation: input.paymentConfirmation } : {}),
    ...(input.creditReminders !== undefined ? { creditReminders: input.creditReminders } : {}),
    ...(input.birthdays !== undefined ? { birthdays: input.birthdays } : {}),
    ...(input.orderEmail !== undefined ? { orderEmail: { enabled: input.orderEmail.enabled, events: { ...current.orderEmail.events, ...(input.orderEmail.events ?? {}) } } } : {}),
    ...(input.expiring !== undefined ? { expiring: input.expiring } : {}),
    ...(input.costPerSmsMinor !== undefined ? { costPerSmsMinor: input.costPerSmsMinor } : {}),
  });
  await saveAutomationConfig(orgId, merged);
  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'comms.automation.updated',
    entityType: 'Setting',
    entityId: 'comms.automation',
    meta: { changed: Object.keys(input) },
  });
  return { automation: merged };
});
