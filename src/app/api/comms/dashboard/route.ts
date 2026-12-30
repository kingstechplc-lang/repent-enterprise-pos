// Repent Enterprise — Communication dashboard (Task 81): the unified KPI view
// for both channels — volumes by status, queue depth, scheduled messages,
// campaign stats, provider health (incl. the Arkesel balance probe), usage by
// category, 14-day series for charts and clearly-labelled cost ESTIMATES.
// Developed and Powered by KINGSTECH PLC.
import { db } from '@/lib/db';
import { route } from '@/lib/api';
import { smsConfigured, smsSenderId } from '@/lib/sms';
import { smtpConfigured, smtpFromAddress } from '@/lib/email';
import { queueDepth } from '@/lib/comms/engine';
import { arkeselBalance, arkeselSandbox } from '@/lib/comms/arkesel';
import { getAutomationConfig } from '@/lib/comms/events';

export const dynamic = 'force-dynamic';

/** Module-level balance cache — the dashboard must not ping Arkesel per load. */
let balanceCache: { at: number; value: Awaited<ReturnType<typeof arkeselBalance>> } | null = null;
const BALANCE_TTL_MS = 5 * 60_000;

async function cachedBalance() {
  if (balanceCache && Date.now() - balanceCache.at < BALANCE_TTL_MS) return balanceCache.value;
  const value = await arkeselBalance();
  balanceCache = { at: Date.now(), value };
  return value;
}

export const GET = route({ permission: 'communication.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const days = Math.min(90, Math.max(7, parseInt(ctx.searchParams.get('days') || '30', 10) || 30));
  const since = new Date(Date.now() - days * 86_400_000);

  const [depth, cfg, smsRows, emailRows, campaigns, campaignStats] = await Promise.all([
    queueDepth(orgId),
    getAutomationConfig(orgId),
    db.smsMessage.findMany({
      where: { orgId, createdAt: { gte: since } },
      select: { status: true, category: true, createdAt: true, segments: true },
      take: 5000, orderBy: { createdAt: 'asc' },
    }),
    db.emailMessage.findMany({
      where: { orgId, createdAt: { gte: since } },
      select: { status: true, category: true, createdAt: true },
      take: 5000, orderBy: { createdAt: 'asc' },
    }),
    db.campaign.findMany({ where: { orgId }, orderBy: { createdAt: 'desc' }, take: 5, select: { id: true, name: true, channel: true, status: true, recipients: true, sentCount: true, failedCount: true, skipped: true, costEstimate: true, createdAt: true } }),
    db.campaign.groupBy({ by: ['status'], where: { orgId }, _count: { _all: true } }),
  ]);

  const countBy = (rows: { status: string }[]) => {
    const out: Record<string, number> = {};
    for (const r of rows) out[r.status] = (out[r.status] ?? 0) + 1;
    return out;
  };
  const categoryBy = (rows: { category: string }[]) => {
    const out: Record<string, number> = {};
    for (const r of rows) out[r.category] = (out[r.category] ?? 0) + 1;
    return out;
  };

  // 14-day series (per channel, per day) — bounded JS aggregation.
  const seriesDays = 14;
  const seriesSince = new Date(Date.now() - seriesDays * 86_400_000);
  const dayKey = (d: Date) => d.toISOString().slice(0, 10);
  const series: Record<string, { date: string; sms: number; email: number }> = {};
  for (let i = seriesDays - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86_400_000);
    series[dayKey(d)] = { date: dayKey(d), sms: 0, email: 0 };
  }
  for (const r of smsRows) if (r.createdAt >= seriesSince && series[dayKey(r.createdAt)]) series[dayKey(r.createdAt)].sms += 1;
  for (const r of emailRows) if (r.createdAt >= seriesSince && series[dayKey(r.createdAt)]) series[dayKey(r.createdAt)].email += 1;

  const smsSegmentsUsed = smsRows
    .filter((r) => r.status === 'SENT' || r.status === 'DELIVERED')
    .reduce((s, r) => s + (r.segments ?? 1), 0);

  const [balance] = await Promise.all([smsConfigured() ? cachedBalance() : Promise.resolve({ smsBalance: null, mainBalance: null, raw: '', error: 'NOT_CONFIGURED' })]);

  const scheduledSms = await db.smsMessage.count({ where: { orgId, status: 'QUEUED', scheduledAt: { gt: new Date() } } });
  const scheduledEmail = await db.emailMessage.count({ where: { orgId, status: 'QUEUED', scheduledAt: { gt: new Date() } } });

  return {
    days,
    totals: {
      sms: {
        count: smsRows.length,
        byStatus: countBy(smsRows),
        byCategory: categoryBy(smsRows),
        segmentsUsed: smsSegmentsUsed,
        costEstimateMinor: smsSegmentsUsed * cfg.costPerSmsMinor,
      },
      email: {
        count: emailRows.length,
        byStatus: countBy(emailRows),
        byCategory: categoryBy(emailRows),
      },
    },
    queue: depth,
    scheduled: { sms: scheduledSms, email: scheduledEmail },
    series: Object.values(series),
    campaigns: { recent: campaigns, byStatus: Object.fromEntries(campaignStats.map((c) => [c.status, c._count._all])) },
    providers: {
      sms: {
        configured: smsConfigured(),
        senderId: smsConfigured() ? smsSenderId() : null,
        sandbox: arkeselSandbox(),
        balance: balance.smsBalance,
        mainBalance: balance.mainBalance,
        balanceError: balance.error ?? null,
        lowCredit: typeof balance.smsBalance === 'number' && balance.smsBalance < 50,
        requiredVars: ['SMS_API_KEY', 'SMS_SENDER_ID'],
      },
      email: {
        configured: smtpConfigured(),
        host: smtpConfigured() ? process.env.SMTP_HOST?.trim() ?? null : null,
        from: smtpConfigured() ? smtpFromAddress() : null,
        requiredVars: ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS'],
        // HONESTY: plain SMTP gives the system no delivery reports — SENT
        // means the server accepted the message, nothing more.
        deliveryTracking: 'accepted-only',
      },
    },
    costs: {
      costPerSmsMinor: cfg.costPerSmsMinor,
      label: 'All cost figures are ESTIMATES at the configured rate — Arkesel/SMTP bills REPENT ENTERPRISE directly on its own accounts.',
    },
  };
});
