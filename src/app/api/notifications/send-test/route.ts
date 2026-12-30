// Repent Enterprise — notification test delivery: runs one TEST event through
// the SAME dispatch path as real events (notify()), so the result is an honest
// end-to-end report of what each configured method actually did:
// in-app created/not, email QUEUED/FAILED/NOT_CONFIGURED/NO_RECIPIENTS, and
// SMS QUEUED/FAILED/NOT_CONFIGURED/NO_RECIPIENTS — Task 81: outbound sends
// enqueue through the durable outbox, so "QUEUED" is the success state here
// (the worker delivers with retries; outcomes land on the row + this feed).
// Developed and Powered by KINGSTECH PLC.
import { route, audit } from '@/lib/api';
import { notify } from '@/lib/notifications';

export const POST = route({ permission: 'settings.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const user = ctx.user;

  const result = await notify({
    orgId,
    event: 'TEST',
    title: 'Test notification',
    body: `This is a test delivery triggered by ${user.name || 'an administrator'} at ${new Date().toISOString().slice(0, 19).replace('T', ' ')} UTC. If you received this by SMS or email and can see it in-app, the delivery methods you enabled are working.`,
    link: null,
    dedupKey: null, // tests always deliver — dedup would defeat the purpose
  });

  await audit({
    orgId,
    userId: user.id,
    action: 'notification.test',
    entityType: 'Notification',
    entityId: result.inApp.notificationId ?? undefined,
    outcome:
      ['SENT', 'QUEUED', 'DELIVERED'].includes(result.email.status) || ['SENT', 'QUEUED', 'DELIVERED'].includes(result.sms.status) || (!result.email.attempted && !result.sms.attempted)
        ? 'SUCCESS'
        : 'FAILURE',
    meta: {
      event: 'TEST',
      inApp: result.inApp.created,
      emailStatus: result.email.status,
      emailError: result.email.error ?? undefined,
      smsStatus: result.sms.status,
      smsError: result.sms.error ?? undefined,
    },
  });

  const channel = (label: string, attempted: boolean, status: string) =>
    attempted ? `${label}: ${status}` : `${label}: not enabled for this event`;
  const inAppNote = result.inApp.created ? 'Test delivered in-app.' : 'In-app is off for this event.';
  const emailNote = channel('Email', result.email.attempted, result.email.status);
  const smsNote = channel('SMS', result.sms.attempted, result.sms.status);

  return {
    inApp: result.inApp,
    email: result.email,
    sms: result.sms,
    summary: `${inAppNote} ${emailNote}. ${smsNote}${result.sms.error ? ` (${result.sms.error})` : ''}.`,
  };
});
