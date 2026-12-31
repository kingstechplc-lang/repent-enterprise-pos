// Repent Enterprise — Task 81 FUNCTIONAL VERIFICATION HARNESS.
// Developed and Powered by KINGSTECH PLC.
//
// Run: bun scripts/e2e-comms-verify.ts   (needs /tmp/comms-e2e-ready — the
// embedded Postgres from scripts/e2e-comms-db.ts)
//
// Verifies the REAL production modules (no reimplementation) against a
// disposable local database + a mock Arkesel-shaped gateway:
//   T1  E.164 normalization variants
//   T2  template rendering + placeholder extraction
//   T3  built-in template seeding + resolution (DB row wins, fallback works)
//   T4  outbox enqueue idempotency (idempotency-key twins never duplicate)
//   T5  worker without credentials → honest NOT_CONFIGURED (nothing sent)
//   T6  Retry action re-arms; with a mock gateway → SENT + providerRef captured
//   T7  signed delivery webhook verification (accept / tampered / stale)
//   T8  delivery reconcile poll: SENT → DELIVERED from the provider's words
//   T9  email: enqueue + cancel; dead-letter after exhausting retries (mock refusal)
//   T10 Arkesel balance probe against the mock
//   T11 credit-reminder sweep: queues once, never duplicates on re-run
//   T12 stale-SENDING crash recovery
//   T13 server-side receipt PDF renders (%PDF magic, non-empty)
//   T14 unsubscribe token round-trip + MARKETING consent revoked
//   T15 (Task 84) the newsletter list as a pre-built campaign audience:
//        legacy audience shapes parse onto sources, subscriber resolution
//        (email-only, opt-outs excluded, overlap counted), live audience
//        options, preview warnings, subscriber-ref'd email enqueue +
//        idempotent re-run, and the newsletter unsubscribe round-trip
import * as http from 'http';
import { readFileSync } from 'fs';

const DB_URL = readFileSync('/tmp/comms-e2e-ready', 'utf8').trim();
process.env.DATABASE_URL = DB_URL;
process.env.DIRECT_URL = DB_URL;

const PASS: string[] = [];
const FAIL: string[] = [];
function check(name: string, cond: boolean, detail?: string) {
  if (cond) { PASS.push(name); console.log(`  PASS ${name}${detail ? ` — ${detail}` : ''}`); }
  else { FAIL.push(name); console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

// ---------------------------------------------------------------------------
// Mock Arkesel-shaped gateway (the documented v2 response shapes)
// ---------------------------------------------------------------------------
let sendCalls = 0;
const mockRefused = new Set<string>(); // recipients the mock refuses
let mockDelivered = new Map<string, string>(); // msgId -> status (reports)
const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://mock');
  res.setHeader('content-type', 'application/json');
  if (req.method === 'POST' && url.pathname.endsWith('/api/v2/sms/send')) {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      sendCalls += 1;
      const parsed = JSON.parse(body || '{}');
      const data: unknown[] = [];
      const invalid: string[] = [];
      for (const r of parsed.recipients ?? []) {
        // The documented v2 shape: refused numbers come back under
        // invalid_numbers — NOT as accepted data rows.
        if (mockRefused.has(r)) invalid.push(r);
        else data.push({ recipient: r, id: `mock-msg-${sendCalls}-${r}` });
      }
      const out: Record<string, unknown> = { status: 'success', data };
      if (invalid.length > 0) out.invalid_numbers = invalid;
      res.end(JSON.stringify(out));
    });
    return;
  }
  if (req.method === 'GET' && url.pathname.endsWith('/api/v2/clients/balance-details')) {
    res.end(JSON.stringify({ status: 'success', data: { sms_balance: '123', main_balance: 'GHS 9.99' } }));
    return;
  }
  if (req.method === 'POST' && url.pathname.endsWith('/api/v2/sms/message-reports')) {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const parsed = JSON.parse(body || '{}');
      const data: Record<string, unknown> = {};
      for (const id of parsed.msg_ids ?? []) {
        const status = mockDelivered.get(id) ?? 'DELIVERED';
        data[id] = { sender: 'REPENT', status, message: 'ok', message_count: 1, sent_at_time: '2026-12-30 08:00:00' };
      }
      res.end(JSON.stringify({ status: 'success', data }));
    });
    return;
  }
  res.statusCode = 404;
  res.end(JSON.stringify({ status: 'error', message: 'unknown mock route' }));
});
await new Promise<void>((resolve) => server.listen(4545, '127.0.0.1', resolve));

// Imports AFTER env — the adapters read process.env at call time.
const { toArkeselE164, renderTemplate, templatePlaceholders, commsMoney } = await import('../src/lib/comms/types');
const { ensureBuiltInTemplates, resolveTemplate } = await import('../src/lib/comms/templates');
const { enqueueSms, enqueueEmail, processCommsQueue, retryMessages, cancelMessages, reconcileSmsDelivery } = await import('../src/lib/comms/engine');
const { verifyArkeselCallback, arkeselBalance, arkeselSend, arkeselMessageReports } = await import('../src/lib/comms/arkesel');
const { buildUnsubscribeToken, verifyUnsubscribeToken, revokeMarketingConsent } = await import('../src/lib/comms/unsubscribe');
const { runCreditReminderSweep, getAutomationConfig, saveAutomationConfig } = await import('../src/lib/comms/events');
const { buildSaleReceiptPdf } = await import('../src/lib/comms/receipt-pdf');
const { parseAudience, resolveAudience, previewCampaign, executeCampaignSend, listAudienceOptions, audienceLabel } = await import('../src/lib/comms/campaigns');
const { db } = await import('../src/lib/db');

const org = (await db.organization.findFirst({ select: { id: true, name: true, currencySymbol: true } }))!;
check('harness: seeded org found', Boolean(org), org?.name);

console.log('\nT1 — E.164 normalization (Arkesel wire format)');
check('local 0-format', toArkeselE164('0244123456') === '233244123456', toArkeselE164('0244123456') ?? 'null');
check('+233 format', toArkeselE164('+233244123456') === '233244123456');
check('bare 233 format', toArkeselE164('233244123456') === '233244123456');
check('spaced input', toArkeselE164('024 412 3456') === '233244123456');
check('garbage rejected', toArkeselE164('abc') === null);
check('too-short rejected', toArkeselE164('0244') === null);

console.log('\nT2 — template rendering');
const rendered = renderTemplate('{{orgName}}: hi {{customerName}}, owed {{amount}} ({{missing}})', { orgName: 'Repent', customerName: 'Akosua', amount: commsMoney(12345) });
check('placeholders substituted + money formatted', rendered === 'Repent: hi Akosua, owed GH₵ 123.45 ()', rendered);
check('placeholder extraction', JSON.stringify(templatePlaceholders('{{a}} and {{ b }}')) === JSON.stringify(['a', 'b']));

console.log('\nT3 — built-in template seeding + resolution');
await ensureBuiltInTemplates(org.id);
const tplRows = await db.messageTemplate.count({ where: { orgId: org.id, isBuiltIn: true } });
check('built-ins seeded (22 expected)', tplRows === 22, `count=${tplRows}`);
const resolved = await resolveTemplate(org.id, 'SMS', 'SALE_RECEIPT_SMS');
check('resolve by DB row', resolved.fromDb && resolved.body.includes('{{saleCode}}'));
const edited = await db.messageTemplate.update({
  where: { orgId_channel_code: { orgId: org.id, channel: 'SMS', code: 'SALE_RECEIPT_SMS' } },
  data: { body: 'EDITED {{saleCode}}' },
  select: { id: true },
});
const resolvedEdited = await resolveTemplate(org.id, 'SMS', 'SALE_RECEIPT_SMS');
check('admin edit wins live', resolvedEdited.body === 'EDITED {{saleCode}}');
await db.messageTemplate.update({ where: { id: edited.id }, data: { body: resolved.body, isActive: true } });

console.log('\nT4 — enqueue idempotency');
// Same key twice — the second enqueue must be a no-op (duplicate: true).
const key = `harness:idem:${Date.now()}`;
const e1 = await enqueueSms({ orgId: org.id, to: '0244123456', message: 'twin', category: 'TEST', idempotencyKey: key });
const e2 = await enqueueSms({ orgId: org.id, to: '0244123456', message: 'twin', category: 'TEST', idempotencyKey: key });
const twinCount = await db.smsMessage.count({ where: { orgId: org.id, idempotencyKey: key } });
check('idempotency twin not duplicated', e2.duplicate === true && twinCount === 1 && e2.id === e1.id);
check('invalid phone not enqueued as sendable', (await enqueueSms({ orgId: org.id, to: 'not-a-phone', message: 'x', category: 'TEST' })).status === 'INVALID_PHONE');

console.log('\nT5 — worker without credentials → honest NOT_CONFIGURED');
delete process.env.SMS_API_KEY;
delete process.env.SMS_SENDER_ID;
delete process.env.SMS_API_URL;
delete process.env.SMS_SANDBOX;
const ncKey = `harness:nc:${Date.now()}`;
await enqueueSms({ orgId: org.id, to: '0244123456', message: 'no creds yet', category: 'TEST', idempotencyKey: ncKey, priority: 9 });
const ncRun = await processCommsQueue({ orgId: org.id, max: 10 });
const ncRow = await db.smsMessage.findUnique({ where: { idempotencyKey: ncKey } });
check('row says NOT_CONFIGURED (nothing sent)', ncRow?.status === 'NOT_CONFIGURED', `summary notConfigured=${ncRun.notConfigured}`);

console.log('\nT6 — Retry re-arms; mock gateway → SENT + providerRef');
process.env.SMS_API_KEY = 'mock-key-123456';
process.env.SMS_SENDER_ID = 'REPENT';
process.env.SMS_API_URL = 'http://127.0.0.1:4545/api/v2/sms/send';
await retryMessages(org.id, { sms: [ncRow!.id] });
const requeued = await db.smsMessage.findUnique({ where: { id: ncRow!.id } });
check('retry action re-queued the row', requeued?.status === 'QUEUED');
const sentRun = await processCommsQueue({ orgId: org.id, max: 10 });
const sentRow = await db.smsMessage.findUnique({ where: { id: ncRow!.id } });
check('worker sent via the mock gateway', sentRow?.status === 'SENT', `sent=${sentRun.sent}`);
check('providerRef captured for tracking', Boolean(sentRow?.providerRef && sentRow.providerRef.startsWith('mock-msg-')), sentRow?.providerRef ?? 'none');
check('linked staff-notification mirroring skipped safely (no notificationId)', sentRow?.notificationId === null);

console.log('\nT7 — signed delivery-webhook verification (the documented algorithm)');
const ts = Math.floor(Date.now() / 1000).toString();
const payload = { id: sentRow!.providerRef!, status: 'DELIVERED', recipient: '233244123456' };
const { createHmac } = await import('crypto');
const canonical = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') return Object.keys(v as Record<string, unknown>).sort().reduce<Record<string, unknown>>((acc, k) => { acc[k] = canonical((v as Record<string, unknown>)[k]); return acc; }, {});
  return v;
};
const canonJson = JSON.stringify(canonical(payload)).replace(/[^\x00-\x7F]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
const sig = `v1=${createHmac('sha256', 'harness-hook-secret').update(`${ts}.${canonJson}`).digest('hex')}`;
check('valid signature accepted', verifyArkeselCallback({ payload, timestampHeader: ts, signatureHeader: sig, secret: 'harness-hook-secret' }));
check('tampered payload rejected', !verifyArkeselCallback({ payload: { ...payload, status: 'FAILED' }, timestampHeader: ts, signatureHeader: sig, secret: 'harness-hook-secret' }));
check('wrong secret rejected', !verifyArkeselCallback({ payload, timestampHeader: ts, signatureHeader: sig, secret: 'other-secret' }));
check('stale timestamp rejected (>5 min)', !verifyArkeselCallback({ payload, timestampHeader: String(Math.floor(Date.now() / 1000) - 600), signatureHeader: sig, secret: 'harness-hook-secret' }));
check('rotation form (two signatures) accepted', verifyArkeselCallback({ payload, timestampHeader: ts, signatureHeader: `v1=deadbeef,${sig}`, secret: 'harness-hook-secret' }));

console.log('\nT8 — delivery reconcile poll: SENT → DELIVERED from the provider');
// A second message that the provider will late-FAIL in the same poll pass.
const failReportKey = `harness:latefail:${Date.now()}`;
await enqueueSms({ orgId: org.id, to: '0201234567', message: 'will late-fail', category: 'TEST', idempotencyKey: failReportKey });
await processCommsQueue({ orgId: org.id, max: 5 });
const lateRow0 = await db.smsMessage.findUnique({ where: { idempotencyKey: failReportKey } });
mockDelivered.set(sentRow!.providerRef!, 'DELIVERED');
mockDelivered.set(lateRow0!.providerRef!, 'UNDELIVERED'); // a documented failure word
const rec = await reconcileSmsDelivery({ orgId: org.id });
const deliveredRow = await db.smsMessage.findUnique({ where: { id: ncRow!.id } });
check('promoted to DELIVERED only from the report', deliveredRow?.status === 'DELIVERED' && Boolean(deliveredRow?.deliveredAt), `delivered=${rec.delivered}`);
const lateRow = await db.smsMessage.findUnique({ where: { idempotencyKey: failReportKey } });
check('late provider failure → FAILED (never faked)', lateRow?.status === 'FAILED' && (lateRow?.error ?? '').includes('UNDELIVERED'), `status=${lateRow?.status} error=${lateRow?.error}`);

console.log('\nT9 — email enqueue/cancel + retry ladder to dead-letter');
const emKey = `harness:email:${Date.now()}`;
const em = await enqueueEmail({ orgId: org.id, to: 'owner@repententerprise.com', subject: 'Harness', text: 'x', html: '<p>x</p>', category: 'TEST', idempotencyKey: emKey });
const emDup = await enqueueEmail({ orgId: org.id, to: 'owner@repententerprise.com', subject: 'Harness', text: 'x', html: '<p>x</p>', category: 'TEST', idempotencyKey: emKey });
check('email twin not duplicated', emDup.duplicate === true && emDup.id === em.id);
const cancelKey = `harness:cancel:${Date.now()}`;
const em2 = await enqueueEmail({ orgId: org.id, to: 'owner@repententerprise.com', subject: 'Cancel me', text: 'x', html: '<p>x</p>', category: 'TEST', idempotencyKey: cancelKey, scheduledAt: new Date(Date.now() + 3600_000) });
const cancelled = await cancelMessages(org.id, { email: [em2.id!] });
const cancelledRow = await db.emailMessage.findUnique({ where: { id: em2.id! } });
check('scheduled email cancelled while queued', cancelled.cancelled === 1 && cancelledRow?.status === 'CANCELLED');
// Retry ladder: no SMTP configured → first worker pass parks NOT_CONFIGURED;
// retry + a REFUSING mock... SMTP cannot be mocked here, so drive the ladder
// through the SMS leg with a gateway error (mock refuses the recipient).
const deadKey = `harness:dead:${Date.now()}`;
mockRefused.add('233209998887');
const deadEnq = await enqueueSms({ orgId: org.id, to: '0209998887', message: 'should dead-letter', category: 'TEST', idempotencyKey: deadKey });
await processCommsQueue({ orgId: org.id, max: 10 });
let deadRow = await db.smsMessage.findUnique({ where: { idempotencyKey: deadKey } });
check('mock-refused recipient honestly rejected', deadRow?.status === 'INVALID_PHONE', `status=${deadRow?.status}`);
// Now a RETRYABLE failure ladder: point the gateway at a dead port so every
// send times out — RETRYING with backoff, then DEAD after 4 attempts. The
// rewinds simulate the clock passing between worker passes.
const ladderKey = `harness:ladder:${Date.now()}`;
const ladderEnq = await enqueueSms({ orgId: org.id, to: '0244123456', message: 'ladder', category: 'TEST', idempotencyKey: ladderKey });
process.env.SMS_API_URL = 'http://127.0.0.1:4599/api/v2/sms/send'; // nothing listens → RETRYABLE
for (let i = 1; i <= 4; i++) {
  if (i > 1) {
    // Simulate the backoff window elapsing.
    await db.smsMessage.update({ where: { idempotencyKey: ladderKey }, data: { nextRetryAt: new Date(Date.now() - 1000) } });
  }
  await processCommsQueue({ orgId: org.id, max: 10 });
  const row = await db.smsMessage.findUnique({ where: { idempotencyKey: ladderKey } });
  if (i < 4) check(`attempt ${i} → RETRYING with nextRetryAt`, row?.status === 'RETRYING' && Boolean(row?.nextRetryAt) && row.attempts === i, `attempts=${row?.attempts}`);
  else check(`attempt ${i} → DEAD after exhausting retries`, row?.status === 'DEAD' && row.attempts === 4, `status=${row?.status} attempts=${row?.attempts}`);
}
process.env.SMS_API_URL = 'http://127.0.0.1:4545/api/v2/sms/send';
deadRow = await db.smsMessage.findUnique({ where: { idempotencyKey: deadKey } });
void ladderEnq;

console.log('\nT10 — Arkesel balance probe (zero-cost live credential proof)');
const bal = await arkeselBalance();
check('balance parsed from the documented shape', bal.smsBalance === 123 && bal.mainBalance === 9.99, `sms=${bal.smsBalance} main=${bal.mainBalance}`);

console.log('\nT11 — credit reminder sweep: queues once, never duplicates');
// Re-run hygiene (Task 84): the reminder counts below are per-RUN — rows a
// previous harness run queued would break them, so they are removed first.
await db.smsMessage.deleteMany({ where: { orgId: org.id, category: 'CREDIT_REMINDER' } });
await db.emailMessage.deleteMany({ where: { orgId: org.id, category: 'CREDIT_REMINDER' } });
// The dev seed has no customers — the harness creates its own (name/phone/
// email + marketing consent granted), exactly as the owner's directory rows.
const harnessCustomer = await db.customer.create({
  data: {
    orgId: org.id, code: `HARN-${Date.now().toString().slice(-6)}`, name: 'Harness Customer',
    phone: '0244123456', email: 'harness-customer@example.com', type: 'RETAIL',
    birthday: new Date(`${new Date().getUTCFullYear()}-${String(new Date().getUTCMonth() + 1).padStart(2, '0')}-${String(new Date().getUTCDate()).padStart(2, '0')}T00:00:00.000Z`), // today — also feeds T14
  },
  select: { id: true, name: true, phone: true, email: true, birthday: true },
});
await db.customerConsent.create({
  data: { customerId: harnessCustomer.id, type: 'MARKETING', granted: true, source: 'harness', grantedAt: new Date() },
});
const customer = harnessCustomer;
check('harness customer created (today birthday + marketing consent)', Boolean(customer));
{
  const inv = await db.invoice.create({
    data: {
      orgId: org.id, customerId: customer.id, number: `HARN-${Date.now().toString().slice(-6)}`,
      status: 'UNPAID', total: 50_000, amountPaid: 0, dueDate: new Date(Date.now() - 5 * 86_400_000),
    },
  });
  await saveAutomationConfig(org.id, { ...(await getAutomationConfig(org.id)), creditReminders: { sms: true, email: true, upcomingDays: 3, gapDays: 7 } });
  const first = await runCreditReminderSweep(org.id);
  check('overdue reminder queued (sms+email)', first.queued >= 2, JSON.stringify(first));
  const second = await runCreditReminderSweep(org.id);
  const reminderSms = await db.smsMessage.count({ where: { orgId: org.id, category: 'CREDIT_REMINDER' } });
  const reminderEmail = await db.emailMessage.count({ where: { orgId: org.id, category: 'CREDIT_REMINDER' } });
  check('re-run queued nothing new (idempotent)', second.queued === 0 && reminderSms + reminderEmail === first.queued, `first=${first.queued} second=${second.queued} rows=${reminderSms}+${reminderEmail}`);
  const msg = await db.smsMessage.findFirst({ where: { orgId: org.id, category: 'CREDIT_REMINDER' }, orderBy: { createdAt: 'asc' } });
  check('reminder copy rendered with outstanding + overdue framing', Boolean(msg?.message.includes('overdue') && msg.message.includes('GH₵')), msg?.message);
  const emRem = await db.emailMessage.findFirst({ where: { orgId: org.id, category: 'CREDIT_REMINDER' }, orderBy: { createdAt: 'asc' } });
  check('reminder email has branded envelope + invoice table', Boolean(emRem?.bodyHtml?.includes('#0f2447') && emRem.bodyHtml.includes('KINGSTECH')), emRem?.subject);
  // Deliver the reminder through the mock too (it is just a queued row).
  const remRun = await processCommsQueue({ orgId: org.id, max: 10 });
  const remRow = await db.smsMessage.findFirst({ where: { orgId: org.id, category: 'CREDIT_REMINDER' } });
  check('reminder delivered by the worker via mock', remRow?.status === 'SENT' && remRun.sent >= 1);
  await db.invoice.delete({ where: { id: inv.id } }).catch(() => undefined);
}

console.log('\nT12 — stale-SENDING crash recovery');
const staleKey = `harness:stale:${Date.now()}`;
const staleEnq = await enqueueSms({ orgId: org.id, to: '0244123456', message: 'stale worker crash', category: 'TEST', idempotencyKey: staleKey });
await db.smsMessage.update({
  where: { id: staleEnq.id! },
  data: { status: 'SENDING', lastAttemptAt: new Date(Date.now() - 10 * 60_000), nextRetryAt: null },
});
await processCommsQueue({ orgId: org.id, max: 10 });
const staleRow = await db.smsMessage.findUnique({ where: { idempotencyKey: staleKey } });
check('stale SENDING row recovered + sent', staleRow?.status === 'SENT');
void staleEnq;

console.log('\nT13 — server-side receipt PDF');
// The dev seed has no sales — create one harness sale with lines + payment.
const branch = await db.branch.findFirst({ where: { orgId: org.id }, select: { id: true } });
const cashier = await db.user.findFirst({ where: { orgId: org.id }, select: { id: true } });
const product = await db.product.findFirst({ where: { orgId: org.id }, select: { id: true, name: true } });
const harnessSale = await db.sale.create({
  data: {
    orgId: org.id, branchId: branch!.id, userId: cashier!.id, code: `HARN-RCP-${Date.now().toString().slice(-5)}`,
    customerId: harnessCustomer.id, channel: 'RETAIL', status: 'COMPLETED',
    subtotal: 10_000, discountTotal: 0, taxTotal: 0, total: 10_000, paidTotal: 10_000, changeDue: 0, costTotal: 5_000,
    lines: { create: [{ productId: product!.id, productName: product!.name, sku: 'HARN-1', qty: 2, unitPrice: 5_000, discount: 0, lineTotal: 10_000, costPrice: 2_500, taxAmount: 0 }] },
    payments: { create: [{ method: 'CASH', amount: 10_000, recordedBy: cashier!.id }] },
  },
  select: { id: true, code: true },
});
const sale = harnessSale;
check('harness sale created', Boolean(sale), sale?.code);
if (sale) {
  const pdf = await buildSaleReceiptPdf(sale.id);
  check('receipt PDF renders (jsPDF, %PDF magic)', Boolean(pdf && pdf.length > 1000 && pdf.subarray(0, 4).toString() === '%PDF'), `${pdf?.length ?? 0} bytes`);
}

console.log('\nT14 — unsubscribe token round-trip + consent revoke');
if (customer) {
  const token = await buildUnsubscribeToken(org.id, 'CUSTOMER', customer.id);
  check('token built (stateless HMAC)', Boolean(token));
  const verified = token ? await verifyUnsubscribeToken(token) : null;
  check('token verifies + carries the org', verified?.orgId === org.id && verified?.kind === 'CUSTOMER' && verified?.id === customer.id);
  check('tampered token rejected', !(await verifyUnsubscribeToken(`${token}x`)));
  if (verified) {
    const ok = await revokeMarketingConsent(org.id, { kind: verified.kind, id: verified.id });
    const consent = await db.customerConsent.findUnique({ where: { customerId_type: { customerId: customer.id, type: 'MARKETING' } } });
    check('MARKETING consent revoked (the ledger campaigns read)', ok && consent?.granted === false && Boolean(consent?.revokedAt));
  }
}

console.log('\nT15 — the newsletter list as a pre-built campaign audience (Task 84)');
{
  // Clean only what a PREVIOUS harness run may have left behind.
  await db.siteSubscriber.deleteMany({ where: { orgId: org.id, email: { contains: 'harness' } } });
  const oldCampaigns = await db.campaign.findMany({ where: { orgId: org.id, name: { startsWith: 'HARNESS T15' } }, select: { id: true } });
  for (const c of oldCampaigns) {
    await db.smsMessage.deleteMany({ where: { campaignId: c.id } });
    await db.emailMessage.deleteMany({ where: { campaignId: c.id } });
  }
  await db.campaign.deleteMany({ where: { orgId: org.id, name: { startsWith: 'HARNESS T15' } } });

  // T15 keeps its OWN deterministic baseline: previous-run T15 customers
  // (and their rows) are removed, and expectations are computed from a
  // captured baseline instead of assuming an empty org. T14's consent
  // revocation on the T11 customer is left untouched.
  const oldT15Customers = await db.customer.findMany({ where: { orgId: org.id, name: 'Harness Newsletter Customer' }, select: { id: true } });
  for (const c of oldT15Customers) {
    await db.smsMessage.deleteMany({ where: { customerId: c.id } });
    await db.emailMessage.deleteMany({ where: { customerId: c.id } });
    await db.customerConsent.deleteMany({ where: { customerId: c.id } });
    await db.invoice.deleteMany({ where: { customerId: c.id } });
  }
  await db.customer.deleteMany({ where: { orgId: org.id, name: 'Harness Newsletter Customer' } });
  const t15Customer = await db.customer.create({
    data: {
      orgId: org.id, code: `HARN-T15-${Date.now().toString().slice(-6)}`, name: 'Harness Newsletter Customer',
      phone: '0244123456', email: 'harness-customer@example.com', type: 'RETAIL',
    },
    select: { id: true, email: true },
  });
  await db.customerConsent.create({ data: { customerId: t15Customer.id, type: 'MARKETING', granted: true, source: 'harness', grantedAt: new Date() } });

  // Re-run hygiene: T14 revokes THIS run's harness customer, but consent rows
  // of EARLIER runs' customers must never linger granted — revoke them all
  // BEFORE the baseline capture so the consented set is exactly the baseline
  // + t15Customer from here on.
  const prevHarnessCustomers = await db.customer.findMany({ where: { orgId: org.id, name: 'Harness Customer' }, select: { id: true } });
  if (prevHarnessCustomers.length > 0) {
    await db.customerConsent.updateMany({
      where: { customerId: { in: prevHarnessCustomers.map((c) => c.id) }, type: 'MARKETING', granted: true },
      data: { granted: false, revokedAt: new Date() },
    });
  }

  const bothLists0 = parseAudience(JSON.stringify({ sources: ['SUBSCRIBERS', 'CUSTOMERS'], consentOnly: true }));
  const subsOnly0 = parseAudience(JSON.stringify({ sources: ['SUBSCRIBERS'], consentOnly: true }));
  const baseEmail = await resolveAudience(org.id, bothLists0, 'EMAIL');
  const baseSubsActive = baseEmail.members.filter((m) => m.kind === 'SUBSCRIBER').length;
  const baseSmsSkip = (await resolveAudience(org.id, subsOnly0, 'SMS')).skippedNoContact;

  // 1 — audience shape parsing: legacy singulars map onto the sources list.
  check('legacy BOTH parses to customers + shop accounts',
    JSON.stringify(parseAudience(JSON.stringify({ source: 'BOTH' })).sources) === JSON.stringify(['CUSTOMERS', 'SHOP_CUSTOMERS']));
  check('legacy SHOP_CUSTOMERS parses',
    parseAudience(JSON.stringify({ source: 'SHOP_CUSTOMERS' })).sources[0] === 'SHOP_CUSTOMERS');
  check('new sources array honoured (subscribers)',
    JSON.stringify(parseAudience(JSON.stringify({ sources: ['SUBSCRIBERS', 'CUSTOMERS'] })).sources) === JSON.stringify(['SUBSCRIBERS', 'CUSTOMERS']));
  check('garbage audience falls back to POS customers',
    JSON.stringify(parseAudience('not json').sources) === JSON.stringify(['CUSTOMERS']));
  check('unknown source keys dropped, empty falls back',
    JSON.stringify(parseAudience(JSON.stringify({ sources: ['NOPE'] })).sources) === JSON.stringify(['CUSTOMERS']));
  check('audienceLabel spells the combined list (stored order preserved)',
    audienceLabel(parseAudience(JSON.stringify({ sources: ['SUBSCRIBERS', 'CUSTOMERS'] }))) === 'Newsletter subscribers + POS customers');

  // 2 — subscribers: two active (one shares the consented customer's address), one opted out.
  const subA = await db.siteSubscriber.create({ data: { orgId: org.id, email: 'harness-sub-a@example.com', name: 'Ama News', source: 'harness' } });
  const subB = await db.siteSubscriber.create({ data: { orgId: org.id, email: 'harness-customer@example.com', name: '', source: 'harness' } }); // same address as the consented customer
  const subC = await db.siteSubscriber.create({ data: { orgId: org.id, email: 'harness-sub-c@example.com', name: 'Opted Out', source: 'harness', unsubscribedAt: new Date() } });

  const bothLists = bothLists0;
  const emailResolved = await resolveAudience(org.id, bothLists, 'EMAIL');
  check('email audience = baseline + 2 active subscribers (opt-out excluded)',
    emailResolved.members.length === baseEmail.members.length + 2 && emailResolved.members.filter((m) => m.kind === 'SUBSCRIBER').length === baseSubsActive + 2,
    JSON.stringify(emailResolved.members.map((m) => `${m.kind}:${m.email}`)));
  check('subscribers have no phone + honest name fallback', emailResolved.members.every((m) => m.kind !== 'SUBSCRIBER' || (m.phone === null && m.name.length > 0)));
  check('opted-out subscriber never resolves', emailResolved.members.every((m) => m.id !== subC.id));
  check('same address on two lists counted as duplicateEmails', emailResolved.duplicateEmails === baseEmail.duplicateEmails + 1, String(emailResolved.duplicateEmails));

  const smsResolved = await resolveAudience(org.id, parseAudience(JSON.stringify({ sources: ['SUBSCRIBERS'] })), 'SMS');
  check('SMS to subscribers-only: every address lands in the honest no-contact skip',
    smsResolved.members.length === 0 && smsResolved.skippedNoContact === baseSmsSkip + 2, `${smsResolved.members.length} members / ${smsResolved.skippedNoContact} skipped`);

  // 3 — the pre-built audience options carry live counts.
  const options = await listAudienceOptions(org.id);
  const subsOpt = options.find((o) => o.key === 'SUBSCRIBERS');
  const custOpt = options.find((o) => o.key === 'CUSTOMERS');
  check('audience options list all three pre-builts', options.length === 3 && options.every((o) => typeof o.count === 'number'));
  check('subscriber option counts ACTIVE subscribers only', subsOpt?.count === baseSmsSkip + 2, String(subsOpt?.count));
  check('customer option counts consented customers', Boolean(custOpt && custOpt.count >= 1), String(custOpt?.count));

  // 4 — a real campaign row: preview + send through the production path.
  const campaign = await db.campaign.create({
    data: {
      orgId: org.id, name: 'HARNESS T15 newsletter blast', channel: 'BOTH', status: 'DRAFT',
      audience: JSON.stringify({ sources: ['SUBSCRIBERS', 'CUSTOMERS'], groupId: null, consentOnly: true }),
      smsBody: 'Hi {{customerName}}, news from {{orgName}} - click nothing, this is a harness.',
      emailSubject: 'News for {{customerName}}',
      emailBody: '<p>Hello {{customerName}}, harness newsletter content.</p>',
      approvedBy: cashier?.id ?? null,
    },
    select: { id: true },
  });
  const preview = await previewCampaign(org.id, campaign.id);
  check('preview resolves the full live audience with honest skip counts',
    preview?.audience.members === baseEmail.members.length + 2 && preview.audience.skippedNoContact === baseEmail.skippedNoContact && preview.audience.skippedNoConsent === baseEmail.skippedNoConsent, JSON.stringify(preview?.audience));
  check('preview carries the combined audience label (stored order)', preview?.campaign.audienceLabel === 'Newsletter subscribers + POS customers');
  check('preview warns subscribers cannot receive SMS (BOTH channel)', preview?.warnings.some((w) => w.includes('cannot receive SMS')) === true);
  check('preview warns about the duplicate address', preview?.warnings.some((w) => w.includes('more than one chosen list')) === true);
  check('preview email sample renders (branded envelope)', Boolean(preview?.sampleEmail?.html?.includes('KINGSTECH')));

  const sent = await executeCampaignSend(org.id, campaign.id);
  check('send enqueues 1 SMS (the consented customer phone) + an email per member',
    sent?.queuedSms === 1 && sent?.queuedEmail === baseEmail.members.length + 2, JSON.stringify(sent));
  const subEmailRow = await db.emailMessage.findFirst({ where: { campaignId: campaign.id, toEmail: 'harness-sub-a@example.com' } });
  check('subscriber email row links back via subscriberId', subEmailRow?.subscriberId === subA.id && subEmailRow.customerId === null && subEmailRow.shopCustomerId === null);
  check('subscriber idempotency key is per-person stable', subEmailRow?.idempotencyKey === `campaign:${campaign.id}:email:SUBSCRIBER:${subA.id}`);
  const custEmailRow = await db.emailMessage.findFirst({ where: { campaignId: campaign.id, toEmail: 'harness-customer@example.com', customerId: t15Customer.id } });
  check('customer email row links via customerId (same address, two people-records)', Boolean(custEmailRow));
  const again = await executeCampaignSend(org.id, campaign.id);
  check('re-send refused (campaign locked after first run)', again === null);

  // 5 — the newsletter unsubscribe round-trip removes the address everywhere.
  const token = await buildUnsubscribeToken(org.id, 'SUBSCRIBER', subA.id);
  check('subscriber unsubscribe token built', Boolean(token));
  const target = token ? await verifyUnsubscribeToken(token) : null;
  check('token verifies with kind SUBSCRIBER', target?.kind === 'SUBSCRIBER' && target?.id === subA.id && target?.orgId === org.id);
  check('old customer-kind token still verifies (both kinds live side by side)', Boolean(await verifyUnsubscribeToken(String(await buildUnsubscribeToken(org.id, 'CUSTOMER', t15Customer.id)))));
  const revoked = await revokeMarketingConsent(org.id, { kind: 'SUBSCRIBER', id: subA.id });
  const subARow = await db.siteSubscriber.findUnique({ where: { id: subA.id } });
  check('revoke stamps unsubscribedAt on the newsletter row', revoked && Boolean(subARow?.unsubscribedAt));
  const afterOptOut = await resolveAudience(org.id, bothLists, 'EMAIL');
  check('next resolve drops the opted-out subscriber automatically',
    afterOptOut.members.length === baseEmail.members.length + 1 && afterOptOut.members.every((m) => m.id !== subA.id), `${afterOptOut.members.length} members`);
  const optionsAfter = await listAudienceOptions(org.id);
  check('audience option count reflects the opt-out live', optionsAfter.find((o) => o.key === 'SUBSCRIBERS')?.count === baseSmsSkip + 1);
  void subB; void subC;
}

server.close();
console.log(`\n================ HARNESS SUMMARY: ${PASS.length} passed, ${FAIL.length} failed ================`);
if (FAIL.length > 0) { console.log('FAILURES:', FAIL); process.exit(1); }
process.exit(0);
