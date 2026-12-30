// Repent Enterprise — the daily communication sweep (Task 81). Developed and
// Powered by KINGSTECH PLC.
//
// Runs once a day at 08:00 Ghana time (Vercel cron, vercel.json) and covers
// everything the in-app heartbeat cannot do while nobody is signed in:
//   1. Scheduled jobs: credit reminders (upcoming + overdue, gap-throttled),
//      birthday greetings (consent-gated), expiring-stock staff alerts.
//   2. Scheduled campaigns that came due → live audience resolve + enqueue.
//   3. A bounded queue SWEEP: due messages, retries, stale-SENDING recovery,
//      and the honest NOT_CONFIGURED recovery (rows from the last 48 h
//      re-queue once credentials exist).
//   4. SMS delivery reconciliation: the Arkesel message-report poll promotes
//      SENT → DELIVERED (or FAILED) using the provider's own words.
//   5. Campaign finalization: SENDING campaigns fold to COMPLETED/PARTIAL.
//
// SECURITY (same honest boundary as the digest sweep): CRON_SECRET must be
// set; the request must carry `Authorization: Bearer <CRON_SECRET>` (exactly
// what Vercel cron sends). Without it: 503 and nothing runs.
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { ensureIntegrationCredentials } from '@/lib/integrations-config';
import { processCommsQueue, reconcileSmsDelivery } from '@/lib/comms/engine';
import { runDailyCommsJobs } from '@/lib/comms/events';
import { executeCampaignSend, finalizeCampaign } from '@/lib/comms/campaigns';

export const dynamic = 'force-dynamic';
export const maxDuration = 60; // Vercel Hobby budget — every pass below is bounded

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim() ?? '';
  if (!secret) {
    return NextResponse.json(
      { ok: false, error: { code: 'NOT_CONFIGURED', message: 'CRON_SECRET is not set — the comms sweep is disarmed. Set it in Vercel → Project → Settings → Environment Variables and redeploy. The in-app heartbeat still drains the queue while an admin is signed in.' } },
      { status: 503 },
    );
  }
  if (req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Missing or wrong bearer token.' } }, { status: 401 });
  }

  // Credential resolution (Task 71/74): no signed-in user here, so the merged
  // view is resolved explicitly — freshest row wins (single-org deployments).
  await ensureIntegrationCredentials();

  const orgs = await db.organization.findMany({ select: { id: true }, take: 50 });
  const jobs: Record<string, unknown>[] = [];

  // 1 + 2 — scheduled jobs and due campaigns, one org at a time.
  for (const org of orgs) {
    try {
      await ensureIntegrationCredentials(org.id);
    } catch { /* env-only view for this org */ }
    const daily = await runDailyCommsJobs(org.id);
    const due = await db.campaign.findMany({
      where: { orgId: org.id, status: 'SCHEDULED', scheduledAt: { lte: new Date() } },
      select: { id: true },
      take: 5,
    });
    const campaignsSent: string[] = [];
    for (const c of due) {
      const r = await executeCampaignSend(org.id, c.id);
      if (r) campaignsSent.push(c.id);
    }
    jobs.push({ orgId: org.id, daily, campaignsSent });
  }

  // 3 — the bounded queue sweep across orgs (delivery + retries + recovery).
  const queue = await processCommsQueue({ sweep: true, max: 50 });

  // 4 — SMS delivery reconciliation by provider report poll.
  const reconcile = await reconcileSmsDelivery({ max: 100 });

  // 5 — fold finished campaigns.
  const sending = await db.campaign.findMany({ where: { status: 'SENDING' }, select: { id: true }, take: 20 });
  for (const c of sending) await finalizeCampaign(c.id);

  return NextResponse.json({
    ok: true,
    data: {
      orgs: orgs.length,
      jobs,
      queue,
      reconcile,
    },
  });
}
