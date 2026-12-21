// Repent Enterprise — "send today's digest now" (Task 60): runs the SAME
// maybeSendDailyDigest the heartbeat/sweep use, bypassing only the time-of-day
// check. The once-per-day claim still applies, so a manual send honestly
// stands in for today's scheduled one. Developed and Powered by KINGSTECH PLC.
import { route, audit } from '@/lib/api';
import { maybeSendDailyDigest } from '@/lib/notifications';

export const POST = route({ permission: 'settings.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const result = await maybeSendDailyDigest(orgId, new Date(), true);

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'notification.digest.send_now',
    entityType: 'Notification',
    outcome: result.sent ? 'SUCCESS' : 'FAILURE',
    reason: result.sent ? undefined : result.reason,
    meta: { email: result.emailStatus ?? 'off', sms: result.smsStatus ?? 'off' },
  });

  return {
    ...result,
    summary:
      result.sent
        ? `Digest sent. Email: ${result.emailStatus ?? 'off'}. SMS: ${result.smsStatus ?? 'off'}. It is recorded in the notifications list — and today's scheduled run stands down (one digest per day).`
        : result.reason === 'ALREADY_SENT'
          ? 'Today\'s digest was already delivered — one digest per day (check the notifications list).'
          : result.reason === 'DISABLED'
            ? 'The daily digest is switched off — enable it first.'
            : 'The digest is not due yet.',
  };
});
