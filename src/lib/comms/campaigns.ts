// Repent Enterprise — coordinated SMS/email marketing campaigns (Task 81).
// Developed and Powered by KINGSTECH PLC.
//
// A campaign is audience + copy + channel(s), snapshotted at creation. The
// send resolves the audience LIVE (at preview AND at send — never stale),
// enforces marketing consent on every promotional send, and enqueues one
// message row per recipient so the delivery report IS the message history.
//
// STATUS MACHINE: DRAFT → SCHEDULED (scheduledAt set) → SENDING (enqueued)
//   → COMPLETED / PARTIAL. CANCELLED is allowed while any messages are still
//   queued (queued rows are cancelled with it).
//
// CONSENT (Ghana Data Protection Act discipline, matching the Stage-8
// ledgers): promotional sends go ONLY to customers with MARKETING consent
// GRANTED on file — POS CustomerConsent and ShopCustomerConsent both — plus
// the customer groups/segment the admin picked. Opt-outs (unsubscribes,
// account deletions) are honoured automatically because every send
// re-resolves the audience.
//
// COSTS: REPENT ENTERPRISE owns and funds its Arkesel + email accounts. Cost
// figures here are ESTIMATES at the admin-configured rate, labelled as
// estimates everywhere they appear — never presented as an invoice.
import { db } from '@/lib/db';
import { audit } from '@/lib/api';
import { enqueueSms, enqueueEmail } from '@/lib/comms/engine';
import { commsEmailEnvelope, resolveTemplate, BUILT_IN_TEMPLATES } from '@/lib/comms/templates';
import { commsMoney, renderTemplate, SMS_MAX_CHARS } from '@/lib/comms/types';
import { buildUnsubscribeUrl } from '@/lib/comms/unsubscribe';
import { getAutomationConfig } from '@/lib/comms/events';

export type CampaignAudience = {
  source: 'CUSTOMERS' | 'SHOP_CUSTOMERS' | 'BOTH';
  /** optional POS customer-group filter */
  groupId?: string | null;
  /** always true for promotional sends — consent enforcement is not optional */
  consentOnly: boolean;
};

export const CAMPAIGN_STATUSES = ['DRAFT', 'SCHEDULED', 'SENDING', 'COMPLETED', 'PARTIAL', 'CANCELLED'] as const;

export function parseAudience(raw: string): CampaignAudience {
  try {
    const v = JSON.parse(raw);
    const source = v?.source === 'SHOP_CUSTOMERS' || v?.source === 'BOTH' ? v.source : 'CUSTOMERS';
    return {
      source,
      groupId: typeof v?.groupId === 'string' && v.groupId.length > 0 ? v.groupId : null,
      consentOnly: v?.consentOnly !== false, // default ON; the API refuses false for promotional sends
    };
  } catch {
    return { source: 'CUSTOMERS', groupId: null, consentOnly: true };
  }
}

export type AudienceMember = {
  kind: 'CUSTOMER' | 'SHOP_CUSTOMER';
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
};

/** Resolves the LIVE, consent-filtered audience (used by preview AND send). */
export async function resolveAudience(orgId: string, audience: CampaignAudience, channel: 'SMS' | 'EMAIL' | 'BOTH'): Promise<{ members: AudienceMember[]; skippedNoContact: number; skippedNoConsent: number }> {
  const members: AudienceMember[] = [];
  let skippedNoContact = 0;
  let skippedNoConsent = 0;

  const wantPhone = channel === 'SMS' || channel === 'BOTH';
  const wantEmail = channel === 'EMAIL' || channel === 'BOTH';

  if (audience.source === 'CUSTOMERS' || audience.source === 'BOTH') {
    const customers = await db.customer.findMany({
      where: {
        orgId, isActive: true,
        ...(audience.groupId ? { customerGroupId: audience.groupId } : {}),
      },
      select: { id: true, name: true, phone: true, email: true },
      take: 5000,
    });
    const consents = customers.length > 0
      ? await db.customerConsent.findMany({ where: { customerId: { in: customers.map((c) => c.id) }, type: 'MARKETING', granted: true }, select: { customerId: true } })
      : [];
    const allowed = new Set(consents.map((c) => c.customerId));
    for (const c of customers) {
      const hasContact = (wantPhone && c.phone) || (wantEmail && c.email);
      if (!hasContact) { skippedNoContact += 1; continue; }
      if (!allowed.has(c.id)) { skippedNoConsent += 1; continue; }
      members.push({ kind: 'CUSTOMER', id: c.id, name: c.name, phone: c.phone, email: c.email });
    }
  }

  if (audience.source === 'SHOP_CUSTOMERS' || audience.source === 'BOTH') {
    const shops = await db.shopCustomer.findMany({
      where: { orgId, isActive: true },
      select: { id: true, name: true, phone: true, email: true },
      take: 5000,
    });
    const consents = shops.length > 0
      ? await db.shopCustomerConsent.findMany({ where: { customerId: { in: shops.map((c) => c.id) }, type: 'MARKETING', granted: true }, select: { customerId: true } })
      : [];
    const allowed = new Set(consents.map((c) => c.customerId));
    for (const c of shops) {
      const hasContact = (wantPhone && c.phone) || (wantEmail && c.email);
      if (!hasContact) { skippedNoContact += 1; continue; }
      if (!allowed.has(c.id)) { skippedNoConsent += 1; continue; }
      members.push({ kind: 'SHOP_CUSTOMER', id: c.id, name: c.name, phone: c.phone, email: c.email });
    }
  }

  return { members, skippedNoContact, skippedNoConsent };
}

export type CampaignPreview = {
  campaign: { id: string; name: string; channel: string; status: string };
  audience: { members: number; skippedNoContact: number; skippedNoConsent: number; sample: AudienceMember[] };
  sampleSms: string | null;
  sampleEmail: { subject: string; html: string } | null;
  costEstimate: { smsSegments: number; smsEstimateMinor: number; label: string };
  warnings: string[];
};

/** Full honest preview: live audience + rendered samples + cost ESTIMATE. */
export async function previewCampaign(orgId: string, campaignId: string): Promise<CampaignPreview | null> {
  const campaign = await db.campaign.findUnique({ where: { id: campaignId } });
  if (!campaign || campaign.orgId !== orgId) return null;
  const audience = parseAudience(campaign.audience);
  const channel = campaign.channel as 'SMS' | 'EMAIL' | 'BOTH';
  const resolved = await resolveAudience(orgId, audience, channel);
  const org = await db.organization.findUnique({ where: { id: orgId }, select: { name: true, phone: true, email: true, address: true, currencySymbol: true } });
  const cfg = await getAutomationConfig(orgId);

  const sample = resolved.members[0] ?? null;
  const first = sample ? (sample.name.split(' ')[0] || sample.name) : 'Customer';
  const vars = { customerName: first, orgName: org?.name ?? 'Repent Enterprise', name: first };

  const sampleSms = campaign.smsBody
    ? renderTemplate(campaign.smsBody, { orgName: org?.name ?? 'Repent Enterprise', message: '', customerName: first, name: first, ...renderExtraVars(campaign.smsBody) }).slice(0, SMS_MAX_CHARS)
    : null;

  let sampleEmail: CampaignPreview['sampleEmail'] = null;
  if (campaign.emailBody && campaign.emailSubject) {
    const unsubUrl = sample ? await buildUnsubscribeUrl(orgId, sample.kind === 'CUSTOMER' ? 'CUSTOMER' : 'SHOP_CUSTOMER', sample.id) : null;
    const html = commsEmailEnvelope(org ?? { name: 'Repent Enterprise' }, {
      title: renderTemplate(campaign.emailSubject, vars),
      bodyHtml: renderTemplate(campaign.emailBody, { ...vars, messageHtml: renderTemplate(campaign.emailBody, vars) }),
      unsubscribeUrl: unsubUrl,
      isMarketing: true,
    });
    sampleEmail = { subject: renderTemplate(campaign.emailSubject, vars), html };
  }

  // Cost estimate: live segment count at the admin's configured rate.
  let smsSegments = 0;
  if (campaign.smsBody && (channel === 'SMS' || channel === 'BOTH')) {
    const perSend = Math.max(1, Math.ceil(renderTemplate(campaign.smsBody, { ...vars, message: '' }).length / 160));
    const phones = resolved.members.filter((m) => m.phone).length;
    smsSegments = perSend * phones;
  }
  return {
    campaign: { id: campaign.id, name: campaign.name, channel: campaign.channel, status: campaign.status },
    audience: {
      members: resolved.members.length,
      skippedNoContact: resolved.skippedNoContact,
      skippedNoConsent: resolved.skippedNoConsent,
      sample: resolved.members.slice(0, 5),
    },
    sampleSms,
    sampleEmail,
    costEstimate: {
      smsSegments,
      smsEstimateMinor: smsSegments * cfg.costPerSmsMinor,
      label: `ESTIMATE at GH₵ ${(cfg.costPerSmsMinor / 100).toFixed(2)} per SMS segment — actual cost is billed by Arkesel on REPENT ENTERPRISE's own account.`,
    },
    warnings: [
      ...(audience.source === 'CUSTOMERS' || audience.source === 'BOTH'
        ? [`POS customers without a phone number (SMS) or email address are skipped automatically.`]
        : []),
      ...(resolved.skippedNoConsent > 0 ? [`${resolved.skippedNoConsent} contactable customers were EXCLUDED — no marketing consent on file (this is the law-abiding default).`] : []),
      ...(smsSegments > 0 ? [`This send will use an estimated ${commsMoney(smsSegments * cfg.costPerSmsMinor)} of SMS credit on the business's Arkesel account.`] : []),
    ],
  };
}

function renderExtraVars(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (/\{\{\s*message\s*\}\}/.test(body)) out.message = 'your message here';
  return out;
}

/**
 * Execute a campaign: resolve the audience, render per-recipient copy and
 * enqueue everything. Scheduled campaigns run through here when due.
 */
export async function executeCampaignSend(orgId: string, campaignId: string, actorUserId?: string): Promise<{ queuedSms: number; queuedEmail: number; skipped: number; members: number } | null> {
  const campaign = await db.campaign.findUnique({ where: { id: campaignId } });
  if (!campaign || campaign.orgId !== orgId) return null;
  if (campaign.status === 'SENDING' || campaign.status === 'COMPLETED') return null;

  const audience = parseAudience(campaign.audience);
  const channel = campaign.channel as 'SMS' | 'EMAIL' | 'BOTH';
  const org = await db.organization.findUnique({ where: { id: orgId }, select: { id: true, name: true, phone: true, email: true, address: true, currencySymbol: true } });
  if (!org) return null;

  // Atomic claim: only one send may transition DRAFT/SCHEDULED → SENDING.
  const claim = await db.campaign.updateMany({
    where: { id: campaignId, status: { in: ['DRAFT', 'SCHEDULED'] } },
    data: { status: 'SENDING', queuedAt: new Date(), sentAt: new Date(), ...(actorUserId ? { approvedBy: actorUserId } : {}) },
  });
  if (claim.count === 0) return null;

  const resolved = await resolveAudience(orgId, audience, channel);

  let queuedSms = 0;
  let queuedEmail = 0;
  for (const m of resolved.members) {
    const first = m.name.split(' ')[0] || m.name;
    const vars = { customerName: first, name: first, orgName: org.name };

    if (campaign.smsBody && (channel === 'SMS' || channel === 'BOTH') && m.phone) {
      const text = renderTemplate(campaign.smsBody, vars).slice(0, SMS_MAX_CHARS);
      const r = await enqueueSms({
        orgId,
        to: m.phone,
        message: text,
        category: 'CAMPAIGN',
        recipientName: m.name,
        idempotencyKey: `campaign:${campaignId}:sms:${m.kind}:${m.id}`,
        refs: m.kind === 'CUSTOMER' ? { campaignId, customerId: m.id } : { campaignId, shopCustomerId: m.id },
      });
      if (!r.duplicate) queuedSms += 1;
    }
    if (campaign.emailBody && campaign.emailSubject && (channel === 'EMAIL' || channel === 'BOTH') && m.email) {
      const unsubUrl = await buildUnsubscribeUrl(orgId, m.kind, m.id);
      const html = commsEmailEnvelope(org, {
        title: renderTemplate(campaign.emailSubject, vars),
        bodyHtml: renderTemplate(campaign.emailBody, vars),
        unsubscribeUrl: unsubUrl,
        isMarketing: true,
      });
      const r = await enqueueEmail({
        orgId,
        to: m.email,
        subject: renderTemplate(campaign.emailSubject, vars),
        text: renderTemplate(campaign.emailBody.replace(/<[^>]+>/g, ' '), vars).replace(/\s+/g, ' ').trim().slice(0, 1200),
        html,
        category: 'CAMPAIGN',
        toName: m.name,
        idempotencyKey: `campaign:${campaignId}:email:${m.kind}:${m.id}`,
        refs: m.kind === 'CUSTOMER' ? { campaignId, customerId: m.id } : { campaignId, shopCustomerId: m.id },
      });
      if (!r.duplicate) queuedEmail += 1;
    }
  }

  // Estimate at the configured rate (labelled as an estimate everywhere) +
  // the resolved audience snapshot. finalizeCampaign() flips SENDING →
  // COMPLETED/PARTIAL once every queued message reaches a terminal state.
  const cfg = await getAutomationConfig(orgId);
  let segments = 0;
  if (campaign.smsBody && (channel === 'SMS' || channel === 'BOTH')) {
    const perSend = Math.max(1, Math.ceil(campaign.smsBody.length / 160));
    segments = perSend * queuedSms;
  }
  await db.campaign.update({
    where: { id: campaignId },
    data: {
      recipients: resolved.members.length,
      skipped: resolved.skippedNoContact + resolved.skippedNoConsent,
      costEstimate: segments * cfg.costPerSmsMinor,
    },
  });

  await audit({
    orgId,
    userId: actorUserId ?? null,
    action: 'comms.campaign.sent',
    entityType: 'Campaign',
    entityId: campaignId,
    meta: { members: resolved.members.length, queuedSms, queuedEmail, skipped: resolved.skippedNoContact + resolved.skippedNoConsent },
  });

  return { queuedSms, queuedEmail, skipped: resolved.skippedNoContact + resolved.skippedNoConsent, members: resolved.members.length };
}

/** Folds queued-but-unsent rows into the final status once the queue drains. */
export async function finalizeCampaign(campaignId: string): Promise<void> {
  try {
    const campaign = await db.campaign.findUnique({ where: { id: campaignId }, select: { status: true } });
    if (!campaign || campaign.status !== 'SENDING') return;
    const pending = await db.smsMessage.count({ where: { campaignId, status: { in: ['QUEUED', 'RETRYING', 'SENDING'] } } })
      + await db.emailMessage.count({ where: { campaignId, status: { in: ['QUEUED', 'RETRYING', 'SENDING'] } } });
    if (pending > 0) return;
    const failed = await db.smsMessage.count({ where: { campaignId, status: { in: ['FAILED', 'DEAD', 'NOT_CONFIGURED', 'INVALID_PHONE', 'CANCELLED'] } } })
      + await db.emailMessage.count({ where: { campaignId, status: { in: ['FAILED', 'DEAD', 'NOT_CONFIGURED', 'CANCELLED'] } } });
    const delivered = await db.smsMessage.count({ where: { campaignId, status: { in: ['SENT', 'DELIVERED'] } } })
      + await db.emailMessage.count({ where: { campaignId, status: { in: ['SENT', 'DELIVERED'] } } });
    await db.campaign.update({
      where: { id: campaignId },
      data: { status: delivered === 0 ? (failed > 0 ? 'PARTIAL' : 'COMPLETED') : failed > 0 ? 'PARTIAL' : 'COMPLETED' },
    });
  } catch (err: any) {
    console.error('[comms] campaign finalize failed:', err?.message ?? err);
  }
}

/** Cancel a campaign and its still-queued messages (SENT stays history). */
export async function cancelCampaign(orgId: string, campaignId: string, actorUserId?: string): Promise<boolean> {
  const campaign = await db.campaign.findUnique({ where: { id: campaignId }, select: { orgId: true, status: true } });
  if (!campaign || campaign.orgId !== orgId) return false;
  if (['COMPLETED', 'CANCELLED'].includes(campaign.status)) return false;
  await db.campaign.update({ where: { id: campaignId }, data: { status: 'CANCELLED' } });
  await db.smsMessage.updateMany({ where: { campaignId, status: { in: ['QUEUED', 'RETRYING'] } }, data: { status: 'CANCELLED' } });
  await db.emailMessage.updateMany({ where: { campaignId, status: { in: ['QUEUED', 'RETRYING'] } }, data: { status: 'CANCELLED' } });
  await audit({
    orgId,
    userId: actorUserId ?? null,
    action: 'comms.campaign.cancelled',
    entityType: 'Campaign',
    entityId: campaignId,
  });
  return true;
}

/** Live per-recipient outcomes (the message history IS the campaign report). */
export async function campaignReport(orgId: string, campaignId: string) {
  const campaign = await db.campaign.findUnique({ where: { id: campaignId } });
  if (!campaign || campaign.orgId !== orgId) return null;
  const [smsStatus, emailStatus, recentSms, recentEmail] = await Promise.all([
    db.smsMessage.groupBy({ by: ['status'], where: { campaignId }, _count: { _all: true } }),
    db.emailMessage.groupBy({ by: ['status'], where: { campaignId }, _count: { _all: true } }),
    db.smsMessage.findMany({ where: { campaignId }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, recipient: true, recipientName: true, status: true, error: true, sentAt: true } }),
    db.emailMessage.findMany({ where: { campaignId }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, toEmail: true, toName: true, status: true, error: true, sentAt: true } }),
  ]);
  return {
    campaign: {
      id: campaign.id, name: campaign.name, channel: campaign.channel, status: campaign.status,
      recipients: campaign.recipients, skipped: campaign.skipped, costEstimate: campaign.costEstimate,
      sentCount: campaign.sentCount, failedCount: campaign.failedCount,
      scheduledAt: campaign.scheduledAt, queuedAt: campaign.queuedAt, sentAt: campaign.sentAt,
    },
    smsStatus: Object.fromEntries(smsStatus.map((s) => [s.status, s._count._all])),
    emailStatus: Object.fromEntries(emailStatus.map((s) => [s.status, s._count._all])),
    recentSms,
    recentEmail,
  };
}

/** Default campaign copy templates (editable snapshots per campaign). */
export function defaultCampaignCopy(orgName: string) {
  const smsDef = BUILT_IN_TEMPLATES.find((t) => t.channel === 'SMS' && t.code === 'CAMPAIGN_SMS');
  const emailDef = BUILT_IN_TEMPLATES.find((t) => t.channel === 'EMAIL' && t.code === 'CAMPAIGN_EMAIL');
  return {
    smsBody: smsDef ? smsDef.body.replace(/\{\{\s*orgName\s*\}\}/g, orgName) : '',
    emailSubject: emailDef ? emailDef.subject?.replace(/\{\{\s*orgName\s*\}\}/g, orgName) ?? `${orgName} — news for you` : '',
    emailBody: emailDef?.body ?? '<p>{{messageHtml}}</p>',
  };
}
