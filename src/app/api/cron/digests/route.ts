// Repent Enterprise — daily-digest catch-up sweep (Task 60). Developed and
// Powered by KINGSTECH PLC.
//
// The owner's scheduled daily sales summary normally fires punctually while
// she is in the app (the bell poll's after() heartbeat). This sweep is the
// guarantee for days nobody was online at the chosen time: Vercel cron calls
// it once a day at 23:58 Ghana time (UTC+0 — schedule in vercel.json) and any
// org whose digest is due-but-unsent for TODAY gets it with the day's final
// numbers. The same exactly-once claim protects both paths — running the
// sweep can never duplicate a digest that already fired.
//
// SECURITY (honest boundary, like every adapter in this codebase): when
// CRON_SECRET is set, the request must carry `Authorization: Bearer
// <CRON_SECRET>` (exactly what Vercel cron sends). When it is NOT set, the
// endpoint answers 503 and does nothing — owner action: set CRON_SECRET in
// Vercel → Project → Settings → Environment Variables. The punctual
// in-app heartbeat works regardless of this secret.
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { maybeSendDailyDigest } from '@/lib/notifications';
import { ensureIntegrationCredentials } from '@/lib/integrations-config';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim() ?? '';
  if (!secret) {
    return NextResponse.json(
      { ok: false, error: { code: 'NOT_CONFIGURED', message: 'CRON_SECRET is not set — the sweep is disarmed. Set it in Vercel → Project → Settings → Environment Variables and redeploy. The in-app heartbeat still delivers the digest while an admin is signed in.' } },
      { status: 503 }
    );
  }
  const expected = `Bearer ${secret}`;
  if (req.headers.get('authorization') !== expected) {
    return NextResponse.json({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Missing or wrong bearer token.' } }, { status: 401 });
  }

  // Every org with a 'notifications' Setting row — the digest config lives
  // inside it; maybeSendDailyDigest itself re-reads and re-checks everything.
  // Credential resolution (Task 71): no signed-in user here, so dashboard
  // credentials (e.g. SMTP for the digest email) are resolved explicitly —
  // freshest row wins, matching the single-org deployments this ships as.
  await ensureIntegrationCredentials();
  const rows = await db.setting.findMany({
    where: { key: 'notifications' },
    select: { orgId: true, value: true },
  });
  const results: { orgId: string; sent: boolean; reason: string }[] = [];
  for (const row of rows) {
    let digestOn = false;
    try {
      const parsed = JSON.parse(row.value);
      digestOn = !!(parsed && typeof parsed === 'object' && (parsed as { digest?: { enabled?: boolean } }).digest?.enabled === true);
    } catch {
      digestOn = false;
    }
    if (!digestOn) {
      results.push({ orgId: row.orgId, sent: false, reason: 'DISABLED' });
      continue;
    }
    const r = await maybeSendDailyDigest(row.orgId);
    results.push({ orgId: row.orgId, sent: r.sent, reason: r.reason });
  }

  return NextResponse.json({
    ok: true,
    data: {
      checked: results.length,
      sent: results.filter((r) => r.sent).length,
      results,
    },
  });
}
