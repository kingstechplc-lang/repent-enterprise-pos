'use client';
// Repent Enterprise — Communication (Task 81): the unified SMS + email
// management hub. Developed and Powered by KINGSTECH PLC.
//
// Tabs: Dashboard (KPIs, provider health incl. the Arkesel balance probe,
// usage by category, honest cost ESTIMATES), Automation (the eight automated
// event categories with per-channel switches), Templates (built-in + custom,
// live preview), Campaigns (audience preview, consent-filtered sends,
// approve/schedule/send, reports), SMS + Email history (searchable, full
// refs, honest statuses incl. DELIVERED-from-provider-reports) and the Queue
// (scheduled/retrying/dead-letter with manual Retry/Cancel/Run-now).
//
// FINANCIAL HONESTY: REPENT ENTERPRISE owns and funds its Arkesel and email
// accounts. Every cost figure here is a clearly-labelled ESTIMATE at the
// admin-configured rate — never an invoice.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiGet, apiPatch, apiPost, apiDelete, errorMessage, qs } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import { PageHeader, Loading, EmptyState, Badge2, PaginationBar, FormDialog, Field, StatCard, Money } from '../app/shared';
import { CATEGORY_LABELS, STATUS_LABELS, STATUS_TONES, COMMS_CATEGORIES, MESSAGE_STATUSES } from '@/lib/comms/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import {
  Send, Mail, MessageSquare, LayoutDashboard, Zap, FileCode2, Megaphone, ListRestart,
  Play, RotateCcw, Ban, CheckCircle2, XCircle, AlertTriangle, Eye, Plus, Pencil, Trash2,
  RefreshCw, Smartphone, Clock, Wallet,
} from 'lucide-react';

const money = (minor: number | null | undefined) => {
  const v = Math.round(Number(minor ?? 0));
  return `GH₵ ${(v / 100).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};
const fmtDate = (d: string | Date | null | undefined) =>
  d ? new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';

function StatusBadge({ status, error }: { status: string | null | undefined; error?: string | null }) {
  if (!status) return null;
  return (
    <Badge2 tone={STATUS_TONES[status] ?? 'slate'} title={error ?? undefined}>
      {STATUS_LABELS[status] ?? status}
    </Badge2>
  );
}

// ---------------------------------------------------------------------------
export default function CommunicationModule() {
  const { user } = useApp();
  const [balance, setBalance] = useState<BalanceInfo | null>(null);
  const [healthKey, setHealthKey] = useState(0);
  // Every consumer refresh (children included) bumps the key; the effect
  // below re-fetches with an alive-guard — state only lands via callbacks.
  const loadHealth = useCallback(() => setHealthKey((k) => k + 1), []);

  useEffect(() => {
    let alive = true;
    apiGet<BalanceInfo>('/api/comms/balance')
      .then((d) => { if (alive) setBalance(d); })
      .catch(() => { if (alive) setBalance(null); });
    return () => { alive = false; };
  }, [healthKey]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Communication"
        description="SMS and email under one honest roof — receipts and reminders your customers receive, campaigns they opted into, and delivery tracking you can trust."
        actions={<HealthStrip info={balance} onRefresh={loadHealth} canTest={can(user, 'communication.send_test')} />}
      />
      <Tabs defaultValue="dashboard" className="gap-4">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="dashboard" className="gap-1.5"><LayoutDashboard className="h-3.5 w-3.5" />Dashboard</TabsTrigger>
          <TabsTrigger value="automation" className="gap-1.5"><Zap className="h-3.5 w-3.5" />Automation</TabsTrigger>
          <TabsTrigger value="templates" className="gap-1.5"><FileCode2 className="h-3.5 w-3.5" />Templates</TabsTrigger>
          <TabsTrigger value="campaigns" className="gap-1.5"><Megaphone className="h-3.5 w-3.5" />Campaigns</TabsTrigger>
          <TabsTrigger value="sms" className="gap-1.5"><MessageSquare className="h-3.5 w-3.5" />SMS history</TabsTrigger>
          <TabsTrigger value="email" className="gap-1.5"><Mail className="h-3.5 w-3.5" />Email history</TabsTrigger>
          <TabsTrigger value="queue" className="gap-1.5"><ListRestart className="h-3.5 w-3.5" />Queue</TabsTrigger>
        </TabsList>
        <TabsContent value="dashboard"><DashboardTab onHealth={loadHealth} /></TabsContent>
        <TabsContent value="automation"><AutomationTab /></TabsContent>
        <TabsContent value="templates"><TemplatesTab /></TabsContent>
        <TabsContent value="campaigns"><CampaignsTab /></TabsContent>
        <TabsContent value="sms"><MessagesTab channel="sms" /></TabsContent>
        <TabsContent value="email"><MessagesTab channel="email" /></TabsContent>
        <TabsContent value="queue"><QueueTab /></TabsContent>
      </Tabs>
    </div>
  );
}

// ------------------------------- Health strip ------------------------------
type BalanceInfo = {
  sms: { configured: boolean; senderId: string | null; missingVars: string[]; sandbox: boolean; balance: { sms: number | null; main: number | null; error: string | null }; webhook: { secretConfigured: boolean; note: string } };
  email: { configured: boolean; host: string | null; from: string | null; missingVars: string[]; deliveryTracking: string };
};

function HealthStrip({ info, onRefresh, canTest }: { info: BalanceInfo | null; onRefresh: () => void; canTest: boolean }) {
  const { toast } = useToast();
  const [testOpen, setTestOpen] = useState(false);
  const [testChannel, setTestChannel] = useState<'SMS' | 'EMAIL'>('SMS');
  const [testTo, setTestTo] = useState('');
  const [testMsg, setTestMsg] = useState('');
  const [testing, setTesting] = useState(false);

  const sendTest = async () => {
    if (testing || !testTo.trim()) return;
    setTesting(true);
    try {
      const d = await apiPost<{ status: string; error: string | null; note: string }>('/api/comms/test', {
        channel: testChannel, to: testTo.trim(), ...(testMsg.trim() ? { message: testMsg.trim() } : {}),
      });
      toast({
        title: d.status === 'SENT' ? `Test ${testChannel} accepted by the provider` : `Test ${testChannel}: ${d.status}`,
        description: d.note,
        variant: d.status === 'SENT' ? undefined : 'destructive',
      });
      onRefresh();
      setTestOpen(false);
    } catch (err) {
      toast({ title: 'Test failed', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {info?.sms.configured ? (
        <Badge2 tone="green" title={`Sender ${info.sms.senderId ?? '—'}${info.sms.sandbox ? ' · SANDBOX (nothing is delivered to networks)' : ''}`}>
          <Smartphone className="h-3 w-3 mr-1 inline" />Arkesel{info.sms.sandbox ? ' (sandbox)' : ''}{typeof info.sms.balance.sms === 'number' ? ` · ${info.sms.balance.sms} credits` : ''}
        </Badge2>
      ) : (
        <Badge2 tone="amber"><Smartphone className="h-3 w-3 mr-1 inline" />SMS not configured</Badge2>
      )}
      {info?.email.configured ? (
        <Badge2 tone="green" title={`${info.email.from} via ${info.email.host}`}><Mail className="h-3 w-3 mr-1 inline" />SMTP ready</Badge2>
      ) : (
        <Badge2 tone="amber"><Mail className="h-3 w-3 mr-1 inline" />SMTP not configured</Badge2>
      )}
      {info?.sms.webhook.secretConfigured ? (
        <Badge2 tone="green" title="Signed delivery callbacks are verified and processed"><CheckCircle2 className="h-3 w-3 mr-1 inline" />Webhooks armed</Badge2>
      ) : (
        <Badge2 tone="slate" title={info?.sms.webhook.note ?? ''}>Webhook callbacks off</Badge2>
      )}
      {typeof info?.sms.balance.sms === 'number' && info.sms.balance.sms < 50 && (
        <Badge2 tone="rose"><AlertTriangle className="h-3 w-3 mr-1 inline" />Low SMS credits</Badge2>
      )}
      {canTest && (
        <>
          <Button variant="outline" size="sm" onClick={() => setTestOpen(true)}><Send className="h-3.5 w-3.5 mr-1" />Test delivery</Button>
          <FormDialog open={testOpen} onOpenChange={setTestOpen} title="Send a test message" description="Runs through the exact production path (queue → provider) and reports the honest outcome. Test messages appear in history." icon={<Send className="h-4 w-4" />}>
            <div className="space-y-3">
              <Field label="Channel">
                <Select value={testChannel} onValueChange={(v) => setTestChannel(v as 'SMS' | 'EMAIL')}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="SMS">SMS (Arkesel)</SelectItem>
                    <SelectItem value="EMAIL">Email (SMTP)</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Field label={testChannel === 'SMS' ? 'Ghana phone number' : 'Email address'}>
                <Input value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder={testChannel === 'SMS' ? 'e.g. 024 123 4567' : 'you@example.com'} />
              </Field>
              <Field label="Message (optional)" hint="Leave empty to use the standard test copy.">
                <Textarea value={testMsg} onChange={(e) => setTestMsg(e.target.value)} rows={3} maxLength={400} />
              </Field>
            </div>
            <div className="flex justify-end gap-2 mt-4">
              <Button variant="outline" onClick={() => setTestOpen(false)}>Cancel</Button>
              <Button onClick={() => void sendTest()} disabled={testing || !testTo.trim()}>{testing ? 'Testing…' : 'Send test'}</Button>
            </div>
          </FormDialog>
        </>
      )}
      <Button variant="ghost" size="sm" onClick={onRefresh} title="Refresh provider health"><RefreshCw className="h-3.5 w-3.5" /></Button>
    </div>
  );
}

// ------------------------------- Dashboard ---------------------------------
type DashData = {
  days: number;
  totals: {
    sms: { count: number; byStatus: Record<string, number>; byCategory: Record<string, number>; segmentsUsed: number; costEstimateMinor: number };
    email: { count: number; byStatus: Record<string, number>; byCategory: Record<string, number> };
  };
  queue: { sms: Record<string, number>; email: Record<string, number> };
  scheduled: { sms: number; email: number };
  series: { date: string; sms: number; email: number }[];
  campaigns: { recent: CampaignRow[]; byStatus: Record<string, number> };
  providers: {
    sms: { configured: boolean; senderId: string | null; sandbox: boolean; balance: number | null; mainBalance: number | null; balanceError: string | null; lowCredit: boolean };
    email: { configured: boolean; host: string | null; from: string | null; deliveryTracking: string };
  };
  costs: { costPerSmsMinor: number; label: string };
};

function DashboardTab({ onHealth }: { onHealth: () => void }) {
  const { user } = useApp();
  const [data, setData] = useState<DashData | null>(null);
  const [days, setDays] = useState(30);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await apiGet<DashData>(`/api/comms/dashboard${qs({ days })}`)); } catch { setData(null); }
    finally { setLoading(false); }
  }, [days]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { onHealth(); }, [days, onHealth]);

  if (loading) return <Loading rows={6} />;
  if (!data) return <EmptyState title="Dashboard unavailable" description="Could not load the communication dashboard." action={<Button onClick={() => void load()}>Retry</Button>} />;

  const sms = data.totals.sms;
  const email = data.totals.email;
  const queueDepth = Object.values(data.queue.sms).reduce((a, b) => a + b, 0) + Object.values(data.queue.email).reduce((a, b) => a + b, 0);
  const maxSeries = Math.max(1, ...data.series.map((s) => Math.max(s.sms, s.email)));
  const runningCampaigns = (data.campaigns.byStatus.SENDING ?? 0) + (data.campaigns.byStatus.SCHEDULED ?? 0);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">The last {data.days} days, from the message history itself.</p>
        <Select value={String(days)} onValueChange={(v) => setDays(Number(v))}>
          <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="7">Last 7 days</SelectItem>
            <SelectItem value="30">Last 30 days</SelectItem>
            <SelectItem value="90">Last 90 days</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard title="SMS sent" value={String((sms.byStatus.SENT ?? 0) + (sms.byStatus.DELIVERED ?? 0))} sub={`${sms.byStatus.DELIVERED ?? 0} confirmed delivered · ${sms.segmentsUsed} segments`} icon={<MessageSquare className="h-4 w-4" />} tone="navy" />
        <StatCard title="Email sent" value={String((email.byStatus.SENT ?? 0) + (email.byStatus.DELIVERED ?? 0))} sub={`${email.byStatus.FAILED ?? 0}${email.byStatus.DEAD ?? 0 ? '+' : ''} failed · accepted-only tracking`} icon={<Mail className="h-4 w-4" />} tone="gold" />
        <StatCard title="In flight" value={String(queueDepth)} sub={`${data.scheduled.sms + data.scheduled.email} scheduled · retries included`} icon={<ListRestart className="h-4 w-4" />} tone="sky" />
        <StatCard title="Campaigns" value={String(runningCampaigns)} sub={`${Object.entries(data.campaigns.byStatus).map(([k, v]) => `${k}:${v}`).join(' · ') || 'none yet'}`} icon={<Megaphone className="h-4 w-4" />} tone="slate" />
      </div>

      {can(user, 'communication.view_reports') && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm font-medium flex items-center gap-2"><Wallet className="h-4 w-4" />Usage & cost estimate</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            <p className="text-sm">
              <b>{sms.segmentsUsed}</b> SMS segments sent in the period · estimated <b>{money(sms.costEstimateMinor)}</b> at the configured rate ({money(data.costs.costPerSmsMinor)}/segment).
            </p>
            <p className="text-xs text-muted-foreground">{data.costs.label}</p>
            {data.providers.sms.balanceError && data.providers.sms.configured && (
              <p className="text-xs text-amber-600">Live Arkesel balance is unavailable right now ({data.providers.sms.balanceError}) — usage figures above are from your own records.</p>
            )}
            {data.providers.email.deliveryTracking === 'accepted-only' && (
              <p className="text-xs text-muted-foreground">Plain SMTP provides no delivery reports — an email counts as SENT when your mail server accepts it, which is as honest as the protocol allows.</p>
            )}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm font-medium">Daily volume (14 days)</CardTitle></CardHeader>
          <CardContent>
            <div className="flex items-end gap-1 h-32">
              {data.series.map((s) => (
                <div key={s.date} className="flex-1 flex flex-col justify-end items-center gap-0.5" title={`${s.date}: ${s.sms} SMS · ${s.email} email`}>
                  <div className="w-full rounded-t bg-sky-500/70" style={{ height: `${Math.max(2, (s.sms / maxSeries) * 100)}%` }} />
                  <div className="w-full bg-amber-400/80" style={{ height: `${Math.max(2, (s.email / maxSeries) * 100)}%` }} />
                </div>
              ))}
            </div>
            <div className="flex gap-4 mt-2 text-xs text-muted-foreground">
              <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-sky-500/70 inline-block" />SMS</span>
              <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-400/80 inline-block" />Email</span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm font-medium">By category ({data.days} days)</CardTitle></CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Category</TableHead>
                  <TableHead className="text-right">SMS</TableHead>
                  <TableHead className="text-right">Email</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {COMMS_CATEGORIES.map((cat) => {
                  const s = sms.byCategory[cat] ?? 0;
                  const e = email.byCategory[cat] ?? 0;
                  if (!s && !e) return null;
                  return (
                    <TableRow key={cat}>
                      <TableCell>{CATEGORY_LABELS[cat] ?? cat}</TableCell>
                      <TableCell className="text-right">{s || '—'}</TableCell>
                      <TableCell className="text-right">{e || '—'}</TableCell>
                    </TableRow>
                  );
                })}
                {Object.values(sms.byCategory).every((v) => !v) && Object.values(email.byCategory).every((v) => !v) && (
                  <TableRow><TableCell colSpan={3} className="text-muted-foreground">Nothing sent in this period yet — automations are off by default; opt in from the Automation tab.</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

// ------------------------------- Automation --------------------------------
type AutomationData = {
  automation: {
    salesReceipt: { sms: boolean; email: boolean };
    paymentConfirmation: { sms: boolean; email: boolean };
    creditReminders: { sms: boolean; email: boolean; upcomingDays: number; gapDays: number };
    birthdays: { sms: boolean; email: boolean };
    orderEmail: { enabled: boolean; events: Record<string, boolean> };
    expiring: { enabled: boolean; days: number };
    costPerSmsMinor: number;
  };
  orderLifecycle: {
    smsEnabled: boolean; emailEnabled: boolean;
    events: { key: string; label: string; sms: boolean; email: boolean }[];
  };
  notes: Record<string, string>;
};

function AutomationTab() {
  const { user, setView, setSettingsFocus } = useApp();
  const { toast } = useToast();
  const [data, setData] = useState<AutomationData | null>(null);
  const [saving, setSaving] = useState(false);
  const [savingOrder, setSavingOrder] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await apiGet<AutomationData>('/api/comms/automation')); } catch { setData(null); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (loading) return <Loading rows={6} />;
  if (!data) return <EmptyState title="Automation unavailable" description="Could not load the automation configuration." action={<Button onClick={() => void load()}>Retry</Button>} />;

  const a = data.automation;
  const canEdit = can(user, 'communication.manage_automation');
  const canEditOrder = can(user, 'settings.manage');
  const set = (patch: Partial<AutomationData['automation']>) => setData({ ...data, automation: { ...a, ...patch } });
  const orderSet = (patch: Partial<AutomationData['orderLifecycle']>) => setData({ ...data, orderLifecycle: { ...data.orderLifecycle, ...patch } });

  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await apiPatch('/api/comms/automation', {
        salesReceipt: a.salesReceipt,
        paymentConfirmation: a.paymentConfirmation,
        creditReminders: a.creditReminders,
        birthdays: a.birthdays,
        expiring: a.expiring,
        costPerSmsMinor: a.costPerSmsMinor,
      });
      toast({ title: 'Automation saved', description: 'New business events will use these channels immediately — every send is consent-aware and honest.' });
      await load();
    } catch (err) {
      toast({ title: 'Could not save', description: errorMessage(err), variant: 'destructive' });
    } finally { setSaving(false); }
  };

  const saveOrder = async () => {
    if (savingOrder) return;
    setSavingOrder(true);
    try {
      await apiPatch('/api/notifications/config', {
        customerSms: {
          enabled: data.orderLifecycle.smsEnabled,
          emailEnabled: data.orderLifecycle.emailEnabled,
          events: Object.fromEntries(data.orderLifecycle.events.map((e) => [e.key, e.sms])),
          emailEvents: Object.fromEntries(data.orderLifecycle.events.map((e) => [e.key, e.email])),
        },
      });
      toast({ title: 'Order notifications saved', description: 'Order lifecycle messages will reach customers on the enabled channels.' });
      await load();
    } catch (err) {
      toast({ title: 'Could not save', description: errorMessage(err), variant: 'destructive' });
    } finally { setSavingOrder(false); }
  };

  const channelRow = (
    key: string,
    title: string,
    description: string,
    sms: boolean, email: boolean,
    onChange: (v: { sms: boolean; email: boolean }) => void,
    canEditThis: boolean,
    extra?: React.ReactNode,
  ) => (
    <div className="rounded-lg border divide-y">
      <div className="flex items-center gap-3 px-3 py-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{title}</p>
          <p className="text-xs text-muted-foreground">{description}</p>
        </div>
        {canEditThis ? (
          <div className="flex items-center gap-4 shrink-0">
            <div className="flex items-center gap-2"><Label className="text-xs text-muted-foreground">SMS</Label><Switch checked={sms} onCheckedChange={(v) => onChange({ sms: v, email })} aria-label={`${title} SMS`} /></div>
            <div className="flex items-center gap-2"><Label className="text-xs text-muted-foreground">Email</Label><Switch checked={email} onCheckedChange={(v) => onChange({ sms, email: v })} aria-label={`${title} email`} /></div>
          </div>
        ) : (
          <div className="flex gap-1.5">{StatusBadge({ status: sms ? 'on' : 'off' })}</div>
        )}
      </div>
      {extra}
    </div>
  );

  const numField = (label: string, value: number, min: number, max: number, onValue: (v: number) => void, hint?: string) => (
    <div className="px-3 py-3 flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{label}</p>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      <Input type="number" min={min} max={max} value={value} onChange={(e) => onValue(Math.max(min, Math.min(max, Number(e.target.value) || min)))} className="w-24" disabled={!canEdit} />
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          {channelRow('salesReceipt', '1 · Sales receipts', 'Sent right after a POS sale completes — the email carries a branded basket + PDF receipt attachment. Only to saved customers with a phone/email on file.', a.salesReceipt.sms, a.salesReceipt.email, (v) => set({ salesReceipt: v }), canEdit)}
          {channelRow('paymentConfirmation', '2 · Payment confirmations', 'Sent when a credit repayment is recorded — amount, method, reference and the remaining balance.', a.paymentConfirmation.sms, a.paymentConfirmation.email, (v) => set({ paymentConfirmation: v }), canEdit)}
          {channelRow('creditReminders', '3 · Credit reminders', data.notes.creditReminders ?? '', a.creditReminders.sms, a.creditReminders.email, (v) => set({ creditReminders: { ...a.creditReminders, ...v } }), canEdit,
            <>
              {numField('Remind before the due date', a.creditReminders.upcomingDays, 1, 30, (v) => set({ creditReminders: { ...a.creditReminders, upcomingDays: v } }), 'Days ahead of the earliest due invoice to send the upcoming reminder.')}
              {numField('Overdue repeat gap', a.creditReminders.gapDays, 1, 90, (v) => set({ creditReminders: { ...a.creditReminders, gapDays: v } }), 'A customer owing past due gets at most one reminder every N days.')}
            </>)}
          {channelRow('birthdays', '6 · Birthday greetings', data.notes.birthdays ?? '', a.birthdays.sms, a.birthdays.email, (v) => set({ birthdays: v }), canEdit)}
        </div>

        <div className="space-y-4">
          {channelRow('expiring', '5 · Expiring-stock staff alerts', `A daily sweep (08:00) posts batches expiring within the window to the staff feed — your per-event delivery methods in Settings → Notifications decide how staff hear about it.`, a.expiring.enabled, false, () => undefined, canEdit,
            numField('Expiry window (days)', a.expiring.days, 1, 90, (v) => set({ expiring: { ...a.expiring, days: v } }), 'Alert when a batch expires within this many days.'))}
          {/* 5 is handled above via staff methods; SMS/Email switches hidden as it follows the staff alert config. */}
          {numField('Cost estimate per SMS segment (pesewas)', a.costPerSmsMinor, 0, 100000, (v) => set({ costPerSmsMinor: v }), `Used ONLY for clearly-labelled estimates (${money(a.costPerSmsMinor)}/segment). The provider bills the business account directly.`)}

          <div className="rounded-lg border divide-y">
            <div className="flex items-center gap-3 px-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">4 · Order lifecycle (online shop)</p>
                <p className="text-xs text-muted-foreground">Placed / confirmed / ready / completed / cancelled — the same toggles as Settings → Notifications → Customer Order Notifications.</p>
              </div>
              {canEditOrder ? (
                <div className="flex items-center gap-4 shrink-0">
                  <div className="flex items-center gap-2"><Label className="text-xs text-muted-foreground">SMS</Label><Switch checked={data.orderLifecycle.smsEnabled} onCheckedChange={(v) => orderSet({ smsEnabled: v })} aria-label="Order SMS master" /></div>
                  <div className="flex items-center gap-2"><Label className="text-xs text-muted-foreground">Email</Label><Switch checked={data.orderLifecycle.emailEnabled} onCheckedChange={(v) => orderSet({ emailEnabled: v })} aria-label="Order email master" /></div>
                </div>
              ) : (
                <Badge2 tone="slate">View only</Badge2>
              )}
            </div>
            {data.orderLifecycle.events.map((e) => (
              <div key={e.key} className="flex items-center gap-3 px-3 py-2.5">
                <p className="text-sm flex-1">{e.label}</p>
                {canEditOrder ? (
                  <div className="flex items-center gap-4 shrink-0">
                    <div className="flex items-center gap-2"><Label className="text-xs text-muted-foreground">SMS</Label><Switch checked={e.sms} onCheckedChange={(v) => orderSet({ events: data.orderLifecycle.events.map((x) => (x.key === e.key ? { ...x, sms: v } : x)) })} aria-label={`${e.label} SMS`} /></div>
                    <div className="flex items-center gap-2"><Label className="text-xs text-muted-foreground">Email</Label><Switch checked={e.email} onCheckedChange={(v) => orderSet({ events: data.orderLifecycle.events.map((x) => (x.key === e.key ? { ...x, email: v } : x)) })} aria-label={`${e.label} email`} /></div>
                  </div>
                ) : (
                  <Badge2 tone={e.sms || e.email ? 'green' : 'slate'}>{[e.sms ? 'SMS' : null, e.email ? 'Email' : null].filter(Boolean).join(' + ') || 'off'}</Badge2>
                )}
              </div>
            ))}
            <div className="px-3 py-3 flex items-center gap-2">
              {canEditOrder && <Button size="sm" onClick={() => void saveOrder()} disabled={savingOrder}>{savingOrder ? 'Saving…' : 'Save order notifications'}</Button>}
              <Button size="sm" variant="outline" onClick={() => { setView('settings'); setSettingsFocus?.('notifications'); }}>Open full settings</Button>
            </div>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2">
        {canEdit ? (
          <Button onClick={() => void save()} disabled={saving}><CheckCircle2 className="h-4 w-4 mr-1" />{saving ? 'Saving…' : 'Save automation'}</Button>
        ) : (
          <Badge2 tone="slate">You need the communication automation permission to change these</Badge2>
        )}
        <p className="text-xs text-muted-foreground">{data.notes.costs}</p>
      </div>
    </div>
  );
}

// ------------------------------- Templates ---------------------------------
type TemplateRow = {
  id: string; channel: string; code: string; name: string; category: string; description: string | null;
  subject: string | null; body: string; isBuiltIn: boolean; isActive: boolean; updatedAt: string;
  placeholders: string[];
};

function TemplatesTab() {
  const { user } = useApp();
  const { toast } = useToast();
  const [rows, setRows] = useState<TemplateRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [channelFilter, setChannelFilter] = useState<string>('ALL');
  const [edit, setEdit] = useState<TemplateRow | null>(null);
  const [draft, setDraft] = useState<{ name: string; subject: string; body: string; isActive: boolean } | null>(null);
  const [preview, setPreview] = useState<{ kind: string; subject?: string; body: string; html?: string } | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createDraft, setCreateDraft] = useState({ channel: 'SMS', code: '', name: '', category: 'CUSTOM', subject: '', body: '' });
  const [savingTpl, setSavingTpl] = useState(false);

  const canManage = can(user, 'communication.manage_templates');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await apiGet<{ items: TemplateRow[] }>('/api/comms/templates');
      setRows(d.items ?? []);
    } catch { setRows([]); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const openEdit = (t: TemplateRow) => {
    setEdit(t);
    setDraft({ name: t.name, subject: t.subject ?? '', body: t.body, isActive: t.isActive });
    setPreview(null);
  };

  const runPreview = async () => {
    if (!edit || !draft) return;
    setPreviewing(true);
    try {
      const d = await apiPost<{ channel: string; subject?: string; body: string; html?: string; segments?: number; length?: number }>('/api/comms/templates/preview', {
        channel: edit.channel,
        code: edit.code,
        body: draft.body,
        ...(edit.channel === 'EMAIL' ? { subject: draft.subject } : {}),
      });
      setPreview({ kind: d.channel, subject: d.subject, body: d.body, html: d.html });
    } catch (err) {
      toast({ title: 'Preview failed', description: errorMessage(err), variant: 'destructive' });
    } finally { setPreviewing(false); }
  };

  const save = async () => {
    if (!edit || !draft || savingTpl) return;
    setSavingTpl(true);
    try {
      await apiPatch(`/api/comms/templates/${edit.id}`, {
        name: draft.name, body: draft.body,
        ...(edit.channel === 'EMAIL' ? { subject: draft.subject } : {}),
        isActive: draft.isActive,
      });
      toast({ title: 'Template saved', description: `${edit.code} is now the live copy for its event.` });
      setEdit(null);
      await load();
    } catch (err) {
      toast({ title: 'Could not save', description: errorMessage(err), variant: 'destructive' });
    } finally { setSavingTpl(false); }
  };

  const create = async () => {
    if (savingTpl) return;
    setSavingTpl(true);
    try {
      await apiPost('/api/comms/templates', {
        channel: createDraft.channel,
        code: createDraft.code.toUpperCase().replace(/[^A-Z0-9_]/g, '_'),
        name: createDraft.name,
        category: createDraft.category.toUpperCase(),
        ...(createDraft.channel === 'EMAIL' ? { subject: createDraft.subject } : {}),
        body: createDraft.body,
      });
      toast({ title: 'Template created', description: 'Custom templates are the starting point for campaigns and internal copy.' });
      setCreateOpen(false);
      await load();
    } catch (err) {
      toast({ title: 'Could not create', description: errorMessage(err), variant: 'destructive' });
    } finally { setSavingTpl(false); }
  };

  const remove = async (t: TemplateRow) => {
    try {
      await apiDelete(`/api/comms/templates/${t.id}`);
      toast({ title: 'Template deleted' });
      await load();
    } catch (err) {
      toast({ title: 'Could not delete', description: errorMessage(err), variant: 'destructive' });
    }
  };

  const filtered = rows.filter((r) => channelFilter === 'ALL' || r.channel === channelFilter);

  if (loading) return <Loading rows={6} />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Select value={channelFilter} onValueChange={setChannelFilter}>
            <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All channels</SelectItem>
              <SelectItem value="SMS">SMS</SelectItem>
              <SelectItem value="EMAIL">Email</SelectItem>
            </SelectContent>
          </Select>
          <p className="text-sm text-muted-foreground">{filtered.length} template{filtered.length === 1 ? '' : 's'} — built-ins resolve by code; edits are live immediately.</p>
        </div>
        {canManage && <Button onClick={() => setCreateOpen(true)}><Plus className="h-4 w-4 mr-1" />Custom template</Button>}
      </div>

      {filtered.length === 0 ? (
        <EmptyState title="No templates" description="Templates load on first visit — retry if this persists." action={<Button onClick={() => void load()}>Retry</Button>} />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((t) => (
            <Card key={t.id} className={t.isActive ? '' : 'opacity-70'}>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-start justify-between gap-2">
                  <span className="min-w-0">
                    {t.name}
                    <span className="block text-[11px] font-mono text-muted-foreground">{t.channel} · {t.code}</span>
                  </span>
                  <Badge2 tone={t.isBuiltIn ? 'navy' : 'gold'}>{t.isBuiltIn ? 'Built-in' : 'Custom'}</Badge2>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <p className="text-xs text-muted-foreground line-clamp-2">{t.subject ? `${t.subject} — ` : ''}{t.body.replace(/\{\{[^}]+\}\}/g, '…').slice(0, 120)}</p>
                <div className="flex flex-wrap gap-1">
                  {t.placeholders.slice(0, 4).map((p) => <span key={p} className="font-mono text-[10px] bg-muted rounded px-1 py-0.5">{`{{${p}}}`}</span>)}
                  {t.placeholders.length > 4 && <span className="text-[10px] text-muted-foreground self-center">+{t.placeholders.length - 4}</span>}
                </div>
                <div className="flex items-center gap-1 pt-1">
                  {canManage ? (
                    <>
                      <Button size="sm" variant="outline" onClick={() => openEdit(t)}><Pencil className="h-3.5 w-3.5 mr-1" />Edit</Button>
                      {!t.isBuiltIn && <Button size="sm" variant="ghost" onClick={() => void remove(t)}><Trash2 className="h-3.5 w-3.5" /></Button>}
                    </>
                  ) : (
                    <Button size="sm" variant="ghost" onClick={() => openEdit(t)}><Eye className="h-3.5 w-3.5 mr-1" />View</Button>
                  )}
                  {!t.isActive && <Badge2 tone="amber">Deactivated</Badge2>}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <FormDialog
        open={!!edit && !!draft}
        onOpenChange={(o) => { if (!o) { setEdit(null); setPreview(null); } }}
        title={edit ? `Edit ${edit.name}` : ''}
        description={edit?.isBuiltIn ? 'Built-in: edits change the live copy for its event; codes are fixed. Deactivate to fall back to nothing (the send is skipped honestly).' : 'Custom template.'}
        icon={<FileCode2 className="h-4 w-4" />}
        wide
      >
        {edit && draft && (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Name"><Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} disabled={!canManage} /></Field>
              {edit.channel === 'EMAIL' && (
                <Field label="Subject"><Input value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} disabled={!canManage} /></Field>
              )}
            </div>
            <Field label="Body" hint={`Placeholders: ${(edit.placeholders.length ? edit.placeholders : ['(none)']).map((p) => `{{${p}}}`).join(', ')} — unknown ones render empty.`}>
              <Textarea rows={7} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} disabled={!canManage} className="font-mono text-xs" />
            </Field>
            {canManage && (
              <div className="flex items-center gap-2">
                <Switch checked={draft.isActive} onCheckedChange={(v) => setDraft({ ...draft, isActive: v })} id="tpl-active" />
                <Label htmlFor="tpl-active">Active (the event uses this copy)</Label>
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <Button variant="outline" onClick={() => void runPreview()} disabled={previewing}>{previewing ? 'Rendering…' : 'Preview with sample data'}</Button>
              {canManage && <Button onClick={() => void save()} disabled={savingTpl || !draft.body.trim()}>{savingTpl ? 'Saving…' : 'Save template'}</Button>}
            </div>
            {preview && (
              <div className="rounded-lg border bg-muted/40 p-3 space-y-2">
                <p className="text-xs font-semibold">{preview.subject ?? `SMS preview (${preview.body.length} chars ≈ ${Math.max(1, Math.ceil(preview.body.length / 160))} segments)`}</p>
                <p className="text-sm whitespace-pre-wrap">{preview.body}</p>
                {preview.html && (
                  <details>
                    <summary className="text-xs text-muted-foreground cursor-pointer">Rendered email HTML</summary>
                    <iframe title="Email preview" srcDoc={preview.html} className="w-full h-72 mt-2 rounded border bg-white" sandbox="" />
                  </details>
                )}
              </div>
            )}
          </div>
        )}
      </FormDialog>

      <FormDialog open={createOpen} onOpenChange={setCreateOpen} title="New custom template" description="Custom templates are campaign starting points; automated events resolve their built-ins by code." icon={<Plus className="h-4 w-4" />}>
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Channel">
              <Select value={createDraft.channel} onValueChange={(v) => setCreateDraft({ ...createDraft, channel: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="SMS">SMS</SelectItem><SelectItem value="EMAIL">Email</SelectItem></SelectContent>
              </Select>
            </Field>
            <Field label="Code" hint="UPPER_SNAKE_CASE"><Input value={createDraft.code} onChange={(e) => setCreateDraft({ ...createDraft, code: e.target.value })} placeholder="SPRING_PROMO_SMS" /></Field>
            <Field label="Name"><Input value={createDraft.name} onChange={(e) => setCreateDraft({ ...createDraft, name: e.target.value })} placeholder="Spring promo" /></Field>
            <Field label="Category"><Input value={createDraft.category} onChange={(e) => setCreateDraft({ ...createDraft, category: e.target.value })} placeholder="CAMPAIGN" /></Field>
          </div>
          {createDraft.channel === 'EMAIL' && <Field label="Subject"><Input value={createDraft.subject} onChange={(e) => setCreateDraft({ ...createDraft, subject: e.target.value })} /></Field>}
          <Field label="Body" hint="Use {{customerName}}, {{orgName}} etc. — rendered per send."><Textarea rows={5} value={createDraft.body} onChange={(e) => setCreateDraft({ ...createDraft, body: e.target.value })} className="font-mono text-xs" /></Field>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
          <Button onClick={() => void create()} disabled={savingTpl || !createDraft.code.trim() || !createDraft.name.trim() || !createDraft.body.trim()}>Create</Button>
        </div>
      </FormDialog>
    </div>
  );
}

// ------------------------------- Campaigns ---------------------------------
type CampaignRow = {
  id: string; name: string; channel: string; status: string;
  audienceParsed: { sources: string[]; groupId: string | null; consentOnly: boolean };
  audienceLabel: string;
  approvedBy?: string | null;
  scheduledAt: string | null; queuedAt: string | null; sentAt: string | null;
  recipients: number; skipped: number; sentCount: number; failedCount: number; costEstimate: number; createdAt: string;
};
type CampaignPreview = {
  campaign: { id: string; name: string; channel: string; status: string; audienceLabel: string };
  audience: { members: number; skippedNoContact: number; skippedNoConsent: number; duplicateEmails: number; sample: { name: string; phone: string | null; email: string | null }[] };
  sampleSms: string | null;
  sampleEmail: { subject: string; html: string } | null;
  costEstimate: { smsSegments: number; smsEstimateMinor: number; label: string };
  warnings: string[];
};
type CampaignReport = {
  campaign: CampaignRow & { sentCount: number; failedCount: number };
  smsStatus: Record<string, number>;
  emailStatus: Record<string, number>;
  recentSms: { id: string; recipient: string; recipientName: string | null; status: string; error: string | null; sentAt: string | null }[];
  recentEmail: { id: string; toEmail: string; toName: string | null; status: string; error: string | null; sentAt: string | null }[];
};

function CampaignsTab() {
  const { user } = useApp();
  const { toast } = useToast();
  const [rows, setRows] = useState<CampaignRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [groups, setGroups] = useState<{ id: string; name: string }[]>([]);
  const [audienceOptions, setAudienceOptions] = useState<{ key: string; label: string; count: number | null; hint: string }[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [draft, setDraft] = useState({ name: '', channel: 'SMS', audienceSources: ['CUSTOMERS'] as string[], groupId: '', smsBody: '', emailSubject: '', emailBody: '' });
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<CampaignRow | null>(null);
  const [preview, setPreview] = useState<CampaignPreview | null>(null);
  const [report, setReport] = useState<CampaignReport | null>(null);
  const [scheduleAt, setScheduleAt] = useState('');
  const [busy, setBusy] = useState(false);

  const canCreate = can(user, 'communication.create_campaign');
  const canApprove = can(user, 'communication.approve_campaign');
  const canSend = can(user, 'communication.send_campaign');
  const canReport = can(user, 'communication.view_reports');

  const load = useCallback(async (p = 1) => {
    setLoading(true);
    try {
      const d = await apiGet<{ items: CampaignRow[]; total: number }>(`/api/comms/campaigns${qs({ page: p, pageSize: 20 })}`);
      setRows(d.items ?? []);
      setTotal(d.total ?? 0);
    } catch { setRows([]); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(page); }, [load, page]);
  useEffect(() => {
    apiGet<{ items: { id: string; name: string }[] }>('/api/customers/groups').then((d) => setGroups(d.items ?? [])).catch(() => setGroups([]));
  }, []);
  // Task 84 - the pre-built audiences with their LIVE sizes (consented
  // customers, shop accounts, newsletter subscribers).
  useEffect(() => {
    apiGet<{ options: { key: string; label: string; count: number | null; hint: string }[] }>('/api/comms/campaigns/audiences')
      .then((d) => setAudienceOptions(d.options ?? []))
      .catch(() => setAudienceOptions([]));
  }, []);

  const toggleSource = (key: string, on: boolean) => {
    setDraft((d) => ({
      ...d,
      audienceSources: on
        ? (d.audienceSources.includes(key) ? d.audienceSources : [...d.audienceSources, key])
        : d.audienceSources.filter((s) => s !== key),
    }));
  };
  const subscribersOnly = draft.audienceSources.length === 1 && draft.audienceSources[0] === 'SUBSCRIBERS';
  const smsWithoutPhones = subscribersOnly && draft.channel === 'SMS';

  const openCampaign = async (c: CampaignRow) => {
    setSelected(c);
    setPreview(null);
    setReport(null);
    setScheduleAt(c.scheduledAt ? c.scheduledAt.slice(0, 16) : '');
    try { setPreview(await apiGet<CampaignPreview>(`/api/comms/campaigns/${c.id}/preview`)); } catch { setPreview(null); }
  };

  const create = async () => {
    if (creating) return;
    setCreating(true);
    try {
      const d = await apiPost<{ id: string }>('/api/comms/campaigns', {
        name: draft.name,
        channel: draft.channel,
        audienceSources: draft.audienceSources.length > 0 ? draft.audienceSources : ['CUSTOMERS'],
        ...(draft.groupId ? { groupId: draft.groupId } : {}),
        ...(draft.channel !== 'EMAIL' ? { smsBody: draft.smsBody } : {}),
        ...(draft.channel !== 'SMS' ? { emailSubject: draft.emailSubject, emailBody: draft.emailBody } : {}),
      });
      toast({ title: 'Campaign created', description: 'Preview the live audience before approving — nothing sends until you do.' });
      setCreateOpen(false);
      setDraft({ name: '', channel: 'SMS', audienceSources: ['CUSTOMERS'], groupId: '', smsBody: '', emailSubject: '', emailBody: '' });
      await load(1);
      const created = (await apiGet<{ items: CampaignRow[] }>('/api/comms/campaigns')).items.find((x) => x.id === d.id);
      if (created) await openCampaign(created);
    } catch (err) {
      toast({ title: 'Could not create', description: errorMessage(err), variant: 'destructive' });
    } finally { setCreating(false); }
  };

  const approve = async () => {
    if (!selected || busy) return;
    setBusy(true);
    try {
      await apiPost(`/api/comms/campaigns/${selected.id}/approve`, scheduleAt ? { scheduledAt: new Date(scheduleAt).toISOString() } : {});
      toast({ title: scheduleAt ? 'Campaign approved + scheduled' : 'Campaign approved', description: scheduleAt ? `Queued to fire at ${scheduleAt} (Ghana time = UTC).` : 'It can now be sent (or scheduled) from here.' });
      await load(page);
      // Re-open from the FRESH list so the status pill reflects the approval.
      const fresh = (await apiGet<{ items: CampaignRow[] }>('/api/comms/campaigns')).items.find((x) => x.id === selected.id);
      if (fresh) await openCampaign(fresh);
    } catch (err) {
      toast({ title: 'Could not approve', description: errorMessage(err), variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const sendNow = async () => {
    if (!selected || busy) return;
    setBusy(true);
    try {
      const r = await apiPost<{ queuedSms: number; queuedEmail: number; members: number; skipped: number }>(`/api/comms/campaigns/${selected.id}/send`);
      toast({ title: 'Campaign sent to the queue', description: `${r.members} consented recipients → ${r.queuedSms} SMS + ${r.queuedEmail} email enqueued (${r.skipped} skipped). Delivery tracking is live in SMS/Email history.` });
      await load(page);
      const fresh = (await apiGet<{ items: CampaignRow[] }>('/api/comms/campaigns')).items.find((x) => x.id === selected.id);
      if (fresh) await openCampaign(fresh);
    } catch (err) {
      toast({ title: 'Could not send', description: errorMessage(err), variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const cancel = async () => {
    if (!selected || busy) return;
    setBusy(true);
    try {
      await apiPost(`/api/comms/campaigns/${selected.id}/approve`, { cancel: true });
      toast({ title: 'Campaign unscheduled', description: 'Back to draft — queued-but-unsent messages stay in the Queue tab for review.' });
      await load(page);
      await openCampaign(selected);
    } catch (err) {
      toast({ title: 'Could not cancel', description: errorMessage(err), variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const loadReport = async () => {
    if (!selected) return;
    try { setReport(await apiGet<CampaignReport>(`/api/comms/campaigns/${selected.id}/report`)); } catch { setReport(null); }
  };

  const remove = async (c: CampaignRow) => {
    try {
      await apiDelete(`/api/comms/campaigns/${c.id}`);
      toast({ title: 'Draft deleted' });
      if (selected?.id === c.id) setSelected(null);
      await load(page);
    } catch (err) {
      toast({ title: 'Could not delete', description: errorMessage(err), variant: 'destructive' });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Coordinated SMS + email marketing — consent-filtered by law and by design; the audience is resolved live at send time.
        </p>
        {canCreate && <Button onClick={() => setCreateOpen(true)}><Plus className="h-4 w-4 mr-1" />New campaign</Button>}
      </div>

      {loading ? <Loading rows={5} /> : rows.length === 0 ? (
        <EmptyState title="No campaigns yet" description="Create one, preview its live consent-filtered audience, approve it, then send." action={canCreate ? <Button onClick={() => setCreateOpen(true)}>New campaign</Button> : undefined} />
      ) : (
        <div className="rounded-lg border overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Channel</TableHead>
                <TableHead>Audience</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Sent / Failed</TableHead>
                <TableHead className="text-right">Est. cost</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((c) => (
                <TableRow key={c.id} className={selected?.id === c.id ? 'bg-muted/50' : ''}>
                  <TableCell>
                    <p className="font-medium">{c.name}</p>
                    <p className="text-[11px] text-muted-foreground">{fmtDate(c.createdAt)}</p>
                  </TableCell>
                  <TableCell><Badge2 tone={c.channel === 'SMS' ? 'sky' : c.channel === 'EMAIL' ? 'gold' : 'navy'}>{c.channel}</Badge2></TableCell>
                  <TableCell className="text-xs">
                    {c.audienceLabel}
                    {c.audienceParsed.groupId ? ' · group' : ''}
                    {c.status !== 'DRAFT' && <span className="text-muted-foreground"> · {c.recipients} recipients, {c.skipped} skipped</span>}
                  </TableCell>
                  <TableCell><div className="flex items-center gap-1.5"><StatusBadge status={c.status} />{c.approvedBy && c.status === 'DRAFT' && <Badge2 tone="green" title="An approver has signed off — it can be sent or scheduled">OK'd</Badge2>}</div></TableCell>
                  <TableCell className="text-right text-xs">{c.sentCount} / {c.failedCount}</TableCell>
                  <TableCell className="text-right text-xs">{c.costEstimate > 0 ? <Money minor={c.costEstimate} /> : '—'}</TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="outline" onClick={() => void openCampaign(c)}><Eye className="h-3.5 w-3.5" /></Button>
                      {canCreate && c.status === 'DRAFT' && <Button size="sm" variant="ghost" onClick={() => void remove(c)}><Trash2 className="h-3.5 w-3.5" /></Button>}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <PaginationBar page={page} totalPages={Math.max(1, Math.ceil(total / 20))} onPage={setPage} total={total} from={(page - 1) * 20 + 1} to={page * 20} />

      <FormDialog
        open={!!selected}
        onOpenChange={(o) => { if (!o) setSelected(null); }}
        title={selected?.name ?? ''}
        description="Live audience preview, approval, scheduling and delivery reports. Nothing sends without approval."
        icon={<Megaphone className="h-4 w-4" />}
        wide
      >
        {selected && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={selected.status} />
              <Badge2 tone="slate">{selected.channel}</Badge2>
              <Badge2 tone="slate">{selected.audienceLabel}</Badge2>
              {selected.approvedBy && selected.status === 'DRAFT' && <Badge2 tone="green">Approved — ready to send or schedule</Badge2>}
              {!selected.approvedBy && selected.status === 'DRAFT' && <Badge2 tone="amber">Not approved yet</Badge2>}
            </div>

            {preview ? (
              <div className="rounded-lg border p-3 space-y-2 text-sm">
                <p><b>{preview.audience.members}</b> consented, contactable recipients · {preview.audience.skippedNoConsent} excluded (no marketing consent) · {preview.audience.skippedNoContact} skipped (no phone/email){preview.audience.duplicateEmails > 0 ? ` · ${preview.audience.duplicateEmails} address${preview.audience.duplicateEmails === 1 ? '' : 'es'} on more than one list` : ''}</p>
                {preview.costEstimate.smsSegments > 0 && (
                  <p className="text-muted-foreground">Estimated {preview.costEstimate.smsSegments} SMS segments ≈ <b>{money(preview.costEstimate.smsEstimateMinor)}</b>. {preview.costEstimate.label}</p>
                )}
                {preview.warnings.map((w) => <p key={w} className="text-xs text-amber-600"><AlertTriangle className="h-3 w-3 inline mr-1" />{w}</p>)}
                {preview.sampleSms && (
                  <div>
                    <p className="text-xs font-semibold mt-1">SMS sample</p>
                    <p className="rounded bg-muted/50 p-2 text-xs whitespace-pre-wrap">{preview.sampleSms}</p>
                  </div>
                )}
                {preview.sampleEmail && (
                  <details>
                    <summary className="text-xs font-semibold cursor-pointer">Email sample: {preview.sampleEmail.subject}</summary>
                    <iframe title="Campaign email preview" srcDoc={preview.sampleEmail.html} className="w-full h-72 mt-2 rounded border bg-white" sandbox="" />
                  </details>
                )}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Loading the live audience preview…</p>
            )}

            <div className="flex flex-wrap items-end gap-2 border-t pt-3">
              {canApprove && selected.status === 'DRAFT' && (
                <>
                  <div>
                    <Label className="text-xs text-muted-foreground">Schedule for later (optional — Ghana time)</Label>
                    <Input type="datetime-local" value={scheduleAt} onChange={(e) => setScheduleAt(e.target.value)} className="w-56" />
                  </div>
                  <Button onClick={() => void approve()} disabled={busy}>{scheduleAt ? 'Approve + schedule' : 'Approve'}</Button>
                </>
              )}
              {canSend && ['DRAFT', 'SCHEDULED'].includes(selected.status) && (
                <Button variant="destructive" onClick={() => void sendNow()} disabled={busy || !selected}><Send className="h-4 w-4 mr-1" />Send now</Button>
              )}
              {canApprove && selected.status === 'SCHEDULED' && <Button variant="outline" onClick={() => void cancel()} disabled={busy}>Unschedule</Button>}
              {canReport && ['SENDING', 'COMPLETED', 'PARTIAL'].includes(selected.status) && <Button variant="outline" onClick={() => void loadReport()} disabled={busy}><RefreshCw className="h-4 w-4 mr-1" />Load report</Button>}
            </div>

            {report && (
              <div className="rounded-lg border p-3 space-y-3 text-sm">
                <p className="text-xs">
                  SMS: {Object.entries(report.smsStatus).map(([k, v]) => `${STATUS_LABELS[k] ?? k}:${v}`).join(' · ') || 'none'} ·
                  Email: {Object.entries(report.emailStatus).map(([k, v]) => `${STATUS_LABELS[k] ?? k}:${v}`).join(' · ') || 'none'}
                </p>
                {report.recentSms.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold">Recent SMS outcomes</p>
                    <div className="mt-1 space-y-1 max-h-40 overflow-auto">
                      {report.recentSms.map((r) => (
                        <div key={r.id} className="flex items-center justify-between gap-2 text-xs">
                          <span className="truncate">{r.recipientName ?? r.recipient}</span>
                          <StatusBadge status={r.status} error={r.error} />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {report.recentEmail.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold">Recent email outcomes</p>
                    <div className="mt-1 space-y-1 max-h-40 overflow-auto">
                      {report.recentEmail.map((r) => (
                        <div key={r.id} className="flex items-center justify-between gap-2 text-xs">
                          <span className="truncate">{r.toName ?? r.toEmail}</span>
                          <StatusBadge status={r.status} error={r.error} />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </FormDialog>

      <FormDialog open={createOpen} onOpenChange={setCreateOpen} title="New campaign" description="Audience and consent are enforced at send time; the copy below is snapshotted per campaign." icon={<Plus className="h-4 w-4" />} wide>
        <div className="space-y-3">
          <Field label="Name"><Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Mother's Day promo" /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Channels">
              <Select value={draft.channel} onValueChange={(v) => setDraft({ ...draft, channel: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="SMS">SMS only</SelectItem><SelectItem value="EMAIL">Email only</SelectItem><SelectItem value="BOTH">SMS + Email</SelectItem></SelectContent>
              </Select>
            </Field>
            {groups.length > 0 && draft.audienceSources.includes('CUSTOMERS') && (
              <Field label="Restrict to customer group (optional)">
                <Select value={draft.groupId || 'ALL'} onValueChange={(v) => setDraft({ ...draft, groupId: v === 'ALL' ? '' : v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All customers</SelectItem>
                    {groups.map((g) => <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
            )}
          </div>
          <Field label="Pre-built audiences" hint="Combine lists freely — each is resolved LIVE at send time and consent-gated, so opt-outs leave automatically.">
            <div className="grid gap-2 sm:grid-cols-3">
              {(audienceOptions.length > 0 ? audienceOptions : [
                { key: 'CUSTOMERS', label: 'POS customers', count: null, hint: 'with marketing consent on file' },
                { key: 'SHOP_CUSTOMERS', label: 'Shop accounts', count: null, hint: 'online accounts with marketing consent' },
                { key: 'SUBSCRIBERS', label: 'Newsletter subscribers', count: null, hint: 'from the website — email addresses only' },
              ]).map((o) => {
                const on = draft.audienceSources.includes(o.key);
                return (
                  <label
                    key={o.key}
                    className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition-colors ${on ? 'border-navy-700/60 bg-navy-700/5 dark:bg-navy-700/20' : 'hover:bg-muted/40'}`}
                  >
                    <Checkbox checked={on} onCheckedChange={(v) => toggleSource(o.key, v === true)} className="mt-0.5" aria-label={`Include ${o.label}`}/>
                    <span className="min-w-0">
                      <span className="flex items-baseline gap-1.5 text-sm font-medium">
                        {o.label}
                        <span className="rounded-full bg-muted px-1.5 text-[11px] font-bold tabular-nums text-muted-foreground">{o.count ?? '…'}</span>
                      </span>
                      <span className="mt-0.5 block text-[11px] leading-snug text-muted-foreground">{o.hint}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </Field>
          {smsWithoutPhones && (
            <p className="text-xs text-amber-600"><AlertTriangle className="h-3 w-3 inline mr-1" />Newsletter subscribers have email addresses only — choose the Email channel (or include customers) so they can receive this campaign.</p>
          )}
          {draft.channel !== 'EMAIL' && (
            <Field label="SMS message" hint="Keep it under 400 characters; use {{customerName}} for personalisation. Marketing consent is enforced automatically.">
              <Textarea rows={3} maxLength={400} value={draft.smsBody} onChange={(e) => setDraft({ ...draft, smsBody: e.target.value })} />
            </Field>
          )}
          {draft.channel !== 'SMS' && (
            <>
              <Field label="Email subject"><Input value={draft.emailSubject} onChange={(e) => setDraft({ ...draft, emailSubject: e.target.value })} placeholder="Something special for you, {{customerName}}" /></Field>
              <Field label="Email body (HTML)" hint="Branded wrapper, unsubscribe link and KINGSTECH credit are added automatically.">
                <Textarea rows={5} value={draft.emailBody} onChange={(e) => setDraft({ ...draft, emailBody: e.target.value })} className="font-mono text-xs" />
              </Field>
            </>
          )}
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
          <Button onClick={() => void create()} disabled={creating || draft.audienceSources.length === 0 || smsWithoutPhones || !draft.name.trim() || (draft.channel !== 'EMAIL' && !draft.smsBody.trim()) || (draft.channel !== 'SMS' && (!draft.emailSubject.trim() || !draft.emailBody.trim()))}>Create draft</Button>
        </div>
      </FormDialog>
    </div>
  );
}

// ------------------------------- History (SMS + Email) ----------------------
type MessageRow = {
  channel: string; id: string; category: string;
  recipient?: string; recipientName?: string | null; message?: string;
  toEmail?: string; toName?: string | null; subject?: string; bodyText?: string | null; attachmentNames?: string[];
  status: string; error: string | null; attempts: number; segments?: number; senderId?: string | null; providerRef?: string | null;
  createdAt: string; lastAttemptAt?: string | null; sentAt: string | null; deliveredAt: string | null; nextRetryAt?: string | null; scheduledAt?: string | null;
  saleId?: string | null; orderId?: string | null; paymentId?: string | null; campaignId?: string | null; customerId?: string | null; shopCustomerId?: string | null;
};

function MessagesTab({ channel }: { channel: 'sms' | 'email' }) {
  const [rows, setRows] = useState<MessageRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('ALL');
  const [category, setCategory] = useState('ALL');
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<MessageRow | null>(null);

  const load = useCallback(async (p = 1) => {
    setLoading(true);
    try {
      const d = await apiGet<{ items: MessageRow[]; total: number }>(`/api/comms/messages${qs({
        channel, page: p, pageSize: 25,
        ...(status !== 'ALL' ? { status } : {}),
        ...(category !== 'ALL' ? { category } : {}),
        ...(q.trim() ? { q: q.trim() } : {}),
      })}`);
      setRows(d.items ?? []);
      setTotal(d.total ?? 0);
    } catch { setRows([]); }
    finally { setLoading(false); }
  }, [channel, status, category, q]);
  useEffect(() => { void load(page); }, [load, page]);

  const target = channel === 'sms' ? 'recipient' : 'toEmail';
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder={`Search ${channel === 'sms' ? 'phone, name, message' : 'address, subject, body'}…`} className="max-w-xs" />
        <Select value={status} onValueChange={(v) => { setStatus(v); setPage(1); }}>
          <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">Any status</SelectItem>
            {MESSAGE_STATUSES.map((s) => <SelectItem key={s} value={s}>{STATUS_LABELS[s]}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={category} onValueChange={(v) => { setCategory(v); setPage(1); }}>
          <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">Any category</SelectItem>
            {COMMS_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{CATEGORY_LABELS[c]}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {loading ? <Loading rows={6} /> : rows.length === 0 ? (
        <EmptyState title={`No ${channel === 'sms' ? 'SMS' : 'email'} history`} description="Messages appear here the moment they are queued — with their real delivery outcome." />
      ) : (
        <div className="rounded-lg border overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>{channel === 'sms' ? 'To' : 'To'}</TableHead>
                <TableHead>Category</TableHead>
                <TableHead className="min-w-52">{channel === 'sms' ? 'Message' : 'Subject'}</TableHead>
                <TableHead>Status</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="text-xs whitespace-nowrap">{fmtDate(r.createdAt)}</TableCell>
                  <TableCell className="text-xs">
                    <p className="font-medium">{r.recipientName ?? r.toName ?? '—'}</p>
                    <p className="text-muted-foreground font-mono">{(r as any)[target] ?? '—'}</p>
                  </TableCell>
                  <TableCell><Badge2 tone="slate">{CATEGORY_LABELS[r.category] ?? r.category}</Badge2></TableCell>
                  <TableCell className="max-w-72">
                    <p className="truncate text-xs">{r.message ?? r.subject ?? '—'}</p>
                  </TableCell>
                  <TableCell><StatusBadge status={r.status} error={r.error} /></TableCell>
                  <TableCell className="text-right"><Button size="sm" variant="ghost" onClick={() => setDetail(r)}><Eye className="h-3.5 w-3.5" /></Button></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <PaginationBar page={page} totalPages={Math.max(1, Math.ceil(total / 25))} onPage={setPage} total={total} from={(page - 1) * 25 + 1} to={page * 25} />

      <FormDialog open={!!detail} onOpenChange={(o) => { if (!o) setDetail(null); }} title="Message detail" icon={<Eye className="h-4 w-4" />} wide>
        {detail && (
          <div className="space-y-3 text-sm">
            <div className="flex flex-wrap gap-2">
              <StatusBadge status={detail.status} error={detail.error} />
              <Badge2 tone="slate">{CATEGORY_LABELS[detail.category] ?? detail.category}</Badge2>
              {detail.segments ? <Badge2 tone="slate">{detail.segments} segment{detail.segments === 1 ? '' : 's'}</Badge2> : null}
              {detail.attachmentNames && detail.attachmentNames.length > 0 && <Badge2 tone="gold">{detail.attachmentNames.join(', ')}</Badge2>}
            </div>
            <div className="grid gap-2 sm:grid-cols-2 text-xs">
              <p>Queued: {fmtDate(detail.createdAt)}</p>
              <p>Last attempt: {fmtDate(detail.lastAttemptAt)}</p>
              <p>Sent: {fmtDate(detail.sentAt)}</p>
              <p>Delivered (provider-confirmed): {fmtDate(detail.deliveredAt)}</p>
              {detail.scheduledAt && <p>Scheduled for: {fmtDate(detail.scheduledAt)}</p>}
              {detail.nextRetryAt && <p>Next retry: {fmtDate(detail.nextRetryAt)}</p>}
              <p>Attempts: {detail.attempts}</p>
              {detail.providerRef && <p className="font-mono truncate">Provider ref: {detail.providerRef}</p>}
            </div>
            {detail.error && <p className="text-xs text-rose-600"><XCircle className="h-3 w-3 inline mr-1" />{detail.error}</p>}
            <div className="rounded bg-muted/50 p-3 text-xs whitespace-pre-wrap max-h-64 overflow-auto">
              {detail.message ?? `${detail.subject ?? ''}\n\n${detail.bodyText ?? ''}`}
            </div>
            {(detail.saleId || detail.orderId || detail.paymentId || detail.campaignId || detail.customerId) && (
              <p className="text-[11px] text-muted-foreground font-mono">
                {[detail.saleId && `sale:${detail.saleId.slice(-6)}`, detail.orderId && 'order', detail.paymentId && 'payment', detail.campaignId && 'campaign', detail.customerId && 'customer'].filter(Boolean).join(' · ')}
              </p>
            )}
          </div>
        )}
      </FormDialog>
    </div>
  );
}

// ------------------------------- Queue --------------------------------------
type QueueRow = MessageRow & { priority: number };

function QueueTab() {
  const { user } = useApp();
  const { toast } = useToast();
  const [channel, setChannel] = useState<'sms' | 'email'>('sms');
  const [rows, setRows] = useState<QueueRow[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const canConfigure = can(user, 'communication.configure');

  const load = useCallback(async (p = 1) => {
    setLoading(true);
    try {
      const d = await apiGet<{ items: QueueRow[]; total: number; counts: Record<string, number> }>(`/api/comms/queue${qs({ channel, page: p, pageSize: 25 })}`);
      setRows(d.items ?? []);
      setTotal(d.total ?? 0);
      setCounts(d.counts ?? {});
    } catch { setRows([]); }
    finally { setLoading(false); setSelected(new Set()); }
  }, [channel]);
  useEffect(() => { void load(page); }, [load, page]);

  const act = async (action: 'retry' | 'cancel' | 'process') => {
    if (busy) return;
    if (action !== 'process' && selected.size === 0) return;
    setBusy(true);
    try {
      const ids = [...selected];
      const r = await apiPost<Record<string, number>>('/api/comms/queue', {
        action,
        ...(action === 'retry' ? { [channel]: ids } : {}),
        ...(action === 'cancel' ? { [channel]: ids } : {}),
      });
      const key = action === 'retry' ? 'retried' : action === 'cancel' ? 'cancelled' : 'sent';
      toast({
        title: action === 'process' ? 'Queue run complete' : action === 'retry' ? 'Messages re-queued' : 'Messages cancelled',
        description: Object.entries(r).map(([k, v]) => `${k}: ${v}`).join(' · ') || 'Nothing to do.',
      });
      await load(page);
    } catch (err) {
      toast({ title: 'Action failed', description: errorMessage(err), variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const toggle = (id: string) => {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={channel} onValueChange={(v) => { setChannel(v as 'sms' | 'email'); setPage(1); }}>
          <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="sms">SMS queue</SelectItem><SelectItem value="email">Email queue</SelectItem></SelectContent>
        </Select>
        <div className="flex flex-wrap gap-1.5">
          {Object.entries(counts).map(([k, v]) => <Badge2 key={k} tone={STATUS_TONES[k] ?? 'slate'}>{STATUS_LABELS[k] ?? k}: {v}</Badge2>)}
        </div>
        <p className="text-xs text-muted-foreground flex-1 min-w-52">
          The queue drains itself while anyone is signed in (every 60s) and via the daily 08:00 sweep — this screen is for the exceptions.
        </p>
        {canConfigure && (
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => void act('process')} disabled={busy}><Play className="h-3.5 w-3.5 mr-1" />Run queue now</Button>
            <Button size="sm" variant="outline" onClick={() => void act('retry')} disabled={busy || selected.size === 0}><RotateCcw className="h-3.5 w-3.5 mr-1" />Retry selected</Button>
            <Button size="sm" variant="outline" onClick={() => void act('cancel')} disabled={busy || selected.size === 0}><Ban className="h-3.5 w-3.5 mr-1" />Cancel selected</Button>
          </div>
        )}
      </div>

      {loading ? <Loading rows={6} /> : rows.length === 0 ? (
        <EmptyState title="Queue clear" description={`No ${channel === 'sms' ? 'SMS' : 'email'} messages waiting — everything queued has been processed.`} />
      ) : (
        <div className="rounded-lg border overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                {canConfigure && <TableHead className="w-8" />}
                <TableHead>When / next attempt</TableHead>
                <TableHead>To</TableHead>
                <TableHead>Category</TableHead>
                <TableHead className="min-w-52">Content</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Tries</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  {canConfigure && (
                    <TableCell>
                      <input type="checkbox" checked={selected.has(r.id)} onChange={() => toggle(r.id)} aria-label="Select message" className="accent-sky-600" />
                    </TableCell>
                  )}
                  <TableCell className="text-xs whitespace-nowrap">
                    <p>{fmtDate(r.createdAt)}</p>
                    {r.nextRetryAt && <p className="text-muted-foreground flex items-center gap-1"><Clock className="h-3 w-3" />{fmtDate(r.nextRetryAt)}</p>}
                    {r.scheduledAt && <p className="text-muted-foreground">for {fmtDate(r.scheduledAt)}</p>}
                  </TableCell>
                  <TableCell className="text-xs font-mono">{r.recipient ?? r.toEmail ?? '—'}</TableCell>
                  <TableCell><Badge2 tone="slate">{CATEGORY_LABELS[r.category] ?? r.category}</Badge2></TableCell>
                  <TableCell className="max-w-72"><p className="truncate text-xs">{r.message ?? r.subject ?? '—'}</p></TableCell>
                  <TableCell><StatusBadge status={r.status} error={r.error} /></TableCell>
                  <TableCell className="text-right text-xs">{r.attempts}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <PaginationBar page={page} totalPages={Math.max(1, Math.ceil(total / 25))} onPage={setPage} total={total} from={(page - 1) * 25 + 1} to={page * 25} />
    </div>
  );
}
