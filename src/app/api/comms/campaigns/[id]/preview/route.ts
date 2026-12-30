// Repent Enterprise — campaign preview (Task 81): the honest pre-flight —
// LIVE audience resolution (consent-filtered, contact-filtered), rendered
// sample copy for both channels and the clearly-labelled cost ESTIMATE.
// Developed and Powered by KINGSTECH PLC.
import { route } from '@/lib/api';
import { previewCampaign } from '@/lib/comms/campaigns';

export const dynamic = 'force-dynamic';

export const GET = route({ permission: 'communication.create_campaign' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const preview = await previewCampaign(orgId, ctx.params.id);
  return preview ?? { notFound: true };
});
