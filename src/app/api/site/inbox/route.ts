// Repent Enterprise — admin WEBSITE CONTENT: contact inbox API (Task 83).
// Developed and Powered by KINGTECH PLC.
//
// GET (content.view) — contact-form submissions, newest first; ?status=
// NEW (default tab) | READ | ARCHIVED.
import { route } from '@/lib/api';
import { listMessages } from '@/lib/site/content';

export const GET = route({ permission: 'content.view' }, async (ctx) => {
  const status = ctx.searchParams.get('status') ?? undefined;
  const items = await listMessages(ctx.user.orgId!, status);
  return { items };
});
