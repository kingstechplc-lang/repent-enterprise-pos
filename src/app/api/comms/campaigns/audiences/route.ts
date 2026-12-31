// Repent Enterprise — pre-built campaign audiences (Task 84): the live,
// honest sizes the New-campaign dialog shows next to each audience choice
// (POS customers with marketing consent, shop accounts with consent, and the
// website's newsletter list). Counts are computed live on every call — the
// same resolution the campaign preview and send perform later.
// Developed and Powered by KINGTECH PLC.
import { route } from '@/lib/api';
import { listAudienceOptions } from '@/lib/comms/campaigns';

export const dynamic = 'force-dynamic';

export const GET = route({ permission: 'communication.view' }, async (ctx) => {
  const options = await listAudienceOptions(ctx.user.orgId!);
  return { options };
});
