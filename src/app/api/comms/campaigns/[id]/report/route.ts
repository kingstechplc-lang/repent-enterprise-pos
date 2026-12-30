// Repent Enterprise — campaign report (Task 81): live per-recipient outcomes
// from the message history itself (the campaignId-linked rows), plus the
// status rollup. Folds SENDING → COMPLETED/PARTIAL when the queue drains.
// Developed and Powered by KINGSTECH PLC.
import { route, ApiError } from '@/lib/api';
import { campaignReport, finalizeCampaign } from '@/lib/comms/campaigns';

export const dynamic = 'force-dynamic';

export const GET = route({ permission: 'communication.view_reports' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  await finalizeCampaign(id); // fold SENDING → final when everything has drained
  const report = await campaignReport(orgId, id);
  if (!report) throw new ApiError(404, 'NOT_FOUND', 'Campaign not found.');
  return report;
});
