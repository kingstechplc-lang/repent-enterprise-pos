// Repent Enterprise — customer-SMS test delivery (Task 48): sends one test
// SMS through the SAME gateway path as real order lifecycle messages, to a
// phone number the administrator chooses. The result is an honest end-to-end
// report — SENT / FAILED / NOT_CONFIGURED / INVALID_PHONE — nothing is ever
// pretended to be sent.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { sendSms, smsConfigured, smsMissingVars } from '@/lib/sms';
import { normalizeGhanaPhone } from '@/lib/paystack';

const bodySchema = z.object({
  phone: z.string().trim().min(1).max(40),
});

export const POST = route({ permission: 'settings.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const user = ctx.user;
  const data = validate(bodySchema, ctx.body);

  if (!smsConfigured()) {
    throw new ApiError(
      503,
      'SMS_NOT_CONFIGURED',
      `The SMS gateway is not configured yet — set ${smsMissingVars().join(' + ')} (Vercel → Project → Settings → Environment Variables) and redeploy. Nothing was sent.`,
    );
  }
  const recipient = normalizeGhanaPhone(data.phone);
  if (!recipient) {
    throw new ApiError(400, 'INVALID_PHONE', 'Enter a valid Ghana phone number (e.g. 024 123 4567) to receive the test SMS.');
  }

  const org = await db.organization.findUnique({ where: { id: orgId }, select: { name: true } });
  const orgName = org?.name ?? 'Repent Enterprise';
  const result = await sendSms({
    to: recipient,
    message: `${orgName}: This is a test SMS from your online shop configuration. Customer order updates will arrive from this sender.`,
  });

  await audit({
    orgId,
    userId: user.id,
    action: 'customer_sms.test',
    entityType: 'Setting',
    entityId: 'customer_sms',
    outcome: result.status === 'SENT' ? 'SUCCESS' : 'FAILURE',
    reason: result.status === 'SENT' ? undefined : `${result.status}${result.error ? `: ${result.error}` : ''}`,
    meta: { recipient, status: result.status },
  });

  if (result.status !== 'SENT') {
    throw new ApiError(502, 'SMS_FAILED', `The gateway refused the message — ${result.error ?? 'no further detail was provided'}. Nothing was delivered.`);
  }

  return {
    sent: true,
    recipient,
    summary: `Test SMS sent to ${recipient}. If it does not arrive within a minute or two, check the sender ID and your provider dashboard.`,
  };
});
