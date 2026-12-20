// Repent Enterprise — notification test delivery: runs one TEST event through
// the SAME dispatch path as real events (notify()), so the result is an honest
// end-to-end report of what each configured method actually did:
// in-app created/not, email SENT/FAILED/NOT_CONFIGURED/NO_RECIPIENTS.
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
    body: `This is a test delivery triggered by ${user.name || 'an administrator'} at ${new Date().toISOString().slice(0, 19).replace('T', ' ')} UTC. If you received this by email and can see it in-app, both delivery methods are working.`,
    link: null,
    dedupKey: null, // tests always deliver — dedup would defeat the purpose
  });

  await audit({
    orgId,
    userId: user.id,
    action: 'notification.test',
    entityType: 'Notification',
    entityId: result.inApp.notificationId ?? undefined,
    outcome: result.email.attempted ? (result.email.status === 'SENT' ? 'SUCCESS' : 'FAILURE') : 'SUCCESS',
    meta: {
      event: 'TEST',
      inApp: result.inApp.created,
      emailStatus: result.email.status,
      emailError: result.email.error ?? undefined,
    },
  });

  return {
    inApp: result.inApp,
    email: result.email,
    summary:
      result.inApp.created && result.email.status === 'SENT'
        ? 'Test delivered in-app and by email.'
        : result.inApp.created
          ? `Test delivered in-app. Email: ${result.email.attempted ? result.email.status : 'not enabled for this event'}.`
          : `In-app is off for this event. Email: ${result.email.attempted ? result.email.status : 'not enabled for this event'}.`,
  };
});
