// Repent Enterprise — Arkesel OTP capability (Task 81): the documented
// generate/verify pair, exposed for staff-driven verification flows and
// provider testing. Billed to the business's Arkesel MAIN balance (not SMS
// credits). Codes are NEVER logged. Rate-limited like every public surface.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, audit, ApiError } from '@/lib/api';
import { arkeselOtpGenerate, arkeselOtpVerify } from '@/lib/comms/arkesel';
import { toArkeselE164 } from '@/lib/comms/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const sendSchema = z.object({
  action: z.literal('send'),
  number: z.string().trim().min(9).max(20),
  expiryMinutes: z.number().int().min(1).max(10).optional(),
});

const verifySchema = z.object({
  action: z.literal('verify'),
  number: z.string().trim().min(9).max(20),
  code: z.string().trim().min(4).max(15),
});

const bodySchema = z.union([sendSchema, verifySchema]);

export const POST = route({ permission: 'communication.send_test', rateLimit: 'comms.otp', rateLimitMax: 10 }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const input = validate(bodySchema, ctx.body);
  const number = toArkeselE164(input.number);
  if (!number) throw new ApiError(400, 'INVALID_PHONE', 'That is not a valid Ghana phone number.');

  if (input.action === 'send') {
    const result = await arkeselOtpGenerate({ number, expiryMinutes: input.expiryMinutes ?? 5 });
    await audit({
      orgId, userId: ctx.user.id, action: 'comms.otp.generated', entityType: 'SmsMessage',
      outcome: result.ok ? 'SUCCESS' : 'FAILURE',
      reason: result.ok ? undefined : result.message,
      meta: { number }, // never the OTP value
    });
    if (!result.ok) throw new ApiError(502, 'OTP_FAILED', result.message ?? 'The OTP could not be generated.');
    return { sent: true, message: result.message ?? 'OTP is being processed for delivery.', expiresMinutes: input.expiryMinutes ?? 5 };
  }

  const result = await arkeselOtpVerify({ number, code: input.code });
  await audit({
    orgId, userId: ctx.user.id, action: 'comms.otp.verified', entityType: 'SmsMessage',
    outcome: result.verified ? 'SUCCESS' : 'FAILURE',
    reason: result.verified ? undefined : result.message,
    meta: { number }, // never the OTP value
  });
  if (!result.verified) throw new ApiError(400, 'OTP_REJECTED', result.message ?? 'Verification failed.');
  return { verified: true, message: 'Verified successfully.' };
});
