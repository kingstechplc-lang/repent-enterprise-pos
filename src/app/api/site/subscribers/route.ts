// Repent Enterprise — admin WEBSITE CONTENT: newsletter subscribers API (Task 83).
// Developed and Powered by KINGTECH PLC.
//
// GET (content.view) — the subscribe list (email + optional name + source +
// opt-out state). The UI derives copy/export actions from the rows client-side;
// there is no send capability here — sending happens through Communication
// campaigns with consent, by design.
import { route } from '@/lib/api';
import { listSubscribers } from '@/lib/site/content';

export const GET = route({ permission: 'content.view' }, async (ctx) => {
  const items = await listSubscribers(ctx.user.orgId!);
  return { items };
});
