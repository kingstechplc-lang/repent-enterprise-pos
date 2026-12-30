// Repent Enterprise — template preview (Task 81): render any template with
// sample data (or the caller's own vars) before saving/using it. Developed
// and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError } from '@/lib/api';
import { db } from '@/lib/db';
import { resolveTemplate, commsEmailEnvelope } from '@/lib/comms/templates';
import { renderTemplate, templatePlaceholders } from '@/lib/comms/types';

export const dynamic = 'force-dynamic';

const previewSchema = z.object({
  channel: z.enum(['SMS', 'EMAIL']),
  code: z.string().trim().min(1).max(60),
  /** optional working body — preview UN SAVED edits without persisting */
  body: z.string().max(4000).optional(),
  subject: z.string().max(200).optional(),
  vars: z.record(z.string(), z.string()).optional(),
});

const SAMPLE_VARS: Record<string, string> = {
  orgName: 'Repent Enterprise',
  customerName: 'Akosua',
  name: 'Akosua',
  saleCode: 'RCP-000123',
  itemCount: '3',
  total: 'GH₵ 125.00',
  amount: 'GH₵ 50.00',
  method: 'mobile money',
  reference: 'PM-889',
  outstanding: 'GH₵ 75.00',
  dueNote: 'A quick reminder:',
  dueNoteSentence: 'Your credit payment is coming due soon.',
  dueDateNote: ' (earliest due date: 2026-01-15)',
  number: 'ORD-000042',
  heading: 'confirmed',
  title: 'Payment received',
  body: 'Your payment has been recorded. Thank you!',
  message: 'Your message here',
  subject: 'Your message here',
  creditNote: '',
  paidNote: ' (cash GH₵ 125.00)',
  feeNote: ' (incl. GH₵ 10.00 delivery)',
  discountNote: '',
  promoNote: '',
  confirmNote: ' — collect at Main Shop',
  arrangement: 'pickup',
  readyNote: 'ready for pickup at Main Shop',
  cancelReasonNote: ' (out of stock)',
  settledNote: '',
  referenceNote: ', ref PM-889',
  itemsTable: '<p>(the basket table renders on the real receipt)</p>',
  invoicesHtml: '<p>(the invoice table renders on the real reminder)</p>',
  creditNoteHtml: '',
  bodyHtml: '<p>Your payment has been recorded. Thank you!</p>',
  messageHtml: '<p>Your message here</p>',
};

export const POST = route({ permission: 'communication.manage_templates' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const input = validate(previewSchema, ctx.body);

  const stored = await resolveTemplate(orgId, input.channel, input.code);
  if (!stored.body && input.body === undefined) {
    throw new ApiError(404, 'NOT_FOUND', 'No template with that code exists (and no working body was supplied).');
  }
  const body = input.body ?? stored.body;
  const subject = input.subject ?? stored.subject ?? '(no subject)';
  const vars = { ...SAMPLE_VARS, ...(input.vars ?? {}) };

  const sms = renderTemplate(body, vars);
  if (input.channel === 'SMS') {
    return { channel: 'SMS', body: sms, placeholders: templatePlaceholders(body), length: sms.length, segments: Math.max(1, Math.ceil(sms.length / 160)) };
  }

  const org = await db.organization.findUnique({ where: { id: orgId }, select: { name: true, phone: true, email: true, address: true, currencySymbol: true } });
  const html = commsEmailEnvelope(org ?? { name: 'Repent Enterprise' }, { title: subject, bodyHtml: body });
  return {
    channel: 'EMAIL',
    subject,
    body,
    html,
    placeholders: templatePlaceholders(body),
  };
});
