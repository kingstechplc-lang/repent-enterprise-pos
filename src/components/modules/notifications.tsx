'use client';
// Repent Enterprise — notifications: org-wide notices with unread highlighting,
// type filter, per-item and mark-all read, email delivery status per row, and
// the admin Delivery Methods card (per-event In-app / Email toggles, SMTP
// status, recipients and a live test delivery). Announcements can be posted by
// settings managers. History is retained (no delete).
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useState } from 'react';
import { apiGet, apiPatch, apiPost, errorMessage, qs } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import { PageHeader, Loading, EmptyState, formatDate, Badge2, PaginationBar } from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FormDialog, Field } from '../app/shared';
import { useToast } from '@/hooks/use-toast';
import {
  Bell, CheckCheck, Megaphone, Info, AlertTriangle, Siren, RefreshCw, Mail, MailX,
  SendHorizonal, Settings2, CheckCircle2, XCircle, MessageSquare,
} from 'lucide-react';

type NotificationRow = {
  id: string; title: string; body: string; type: string;
  event: string | null; link: string | null; isRead: boolean;
  emailStatus: string | null; emailError: string | null;
  createdAt: string;
};

const TYPE_ICONS: Record<string, React.ReactNode> = {
  INFO: <Info className="h-4 w-4 text-sky-600" />,
  WARNING: <AlertTriangle className="h-4 w-4 text-amber-600" />,
  CRITICAL: <Siren className="h-4 w-4 text-rose-600" />,
  SYNC: <RefreshCw className="h-4 w-4 text-violet-600" />,
};

function EmailStatusBadge({ n }: { n: NotificationRow }) {
  if (!n.emailStatus) return null;
  const map: Record<string, { tone: 'green' | 'rose' | 'amber' | 'slate'; icon: React.ReactNode; label: string }> = {
    SENT: { tone: 'green', icon: <Mail className="h-3 w-3 mr-1 inline" />, label: 'Email sent' },
    FAILED: { tone: 'rose', icon: <MailX className="h-3 w-3 mr-1 inline" />, label: 'Email failed' },
    NOT_CONFIGURED: { tone: 'amber', icon: <MailX className="h-3 w-3 mr-1 inline" />, label: 'Email not configured' },
    NO_RECIPIENTS: { tone: 'amber', icon: <MailX className="h-3 w-3 mr-1 inline" />, label: 'Email: no recipients' },
  };
  const cfg = map[n.emailStatus] ?? { tone: 'slate' as const, icon: <Mail className="h-3 w-3 mr-1 inline" />, label: `Email: ${n.emailStatus.toLowerCase()}` };
  return (
    <Badge2 tone={cfg.tone} title={n.emailError ?? undefined}>
      {cfg.icon}{cfg.label}
    </Badge2>
  );
}

export default function NotificationsModule() {
  const { user } = useApp();
  const { toast } = useToast();
  const canAnnounce = can(user, 'settings.manage');

  const [items, setItems] = useState<NotificationRow[]>([]);
  const [total, setTotal] = useState(0);
  const [unreadCount, setUnreadCount] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [announceOpen, setAnnounceOpen] = useState(false);
  const [methodsKey, setMethodsKey] = useState(0); // reload methods card on demand

  const load = useCallback(async (p = 1) => {
    setLoading(true);
    try {
      const d = await apiGet<{ items: NotificationRow[]; total: number; unreadCount: number }>(`/api/notifications${qs({
        page: p, pageSize,
        ...(typeFilter !== 'ALL' ? { type: typeFilter } : {}),
        ...(unreadOnly ? { unread: 'true' } : {}),
      })}`);
      setItems(d.items ?? []);
      setTotal(d.total ?? 0);
      setUnreadCount(d.unreadCount ?? 0);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [typeFilter, unreadOnly, pageSize]);

  useEffect(() => { void load(page); }, [load, page]);

  const markRead = async (n: NotificationRow) => {
    if (n.isRead) return;
    try {
      await apiPatch('/api/notifications', { ids: [n.id] });
      await load(page);
    } catch (err) {
      toast({ title: 'Could not mark as read', description: errorMessage(err), variant: 'destructive' });
    }
  };

  const markAllRead = async () => {
    try {
      const d = await apiPatch<{ updated: number }>('/api/notifications', { all: true });
      toast({ title: 'All caught up', description: `${d.updated} notification${d.updated === 1 ? '' : 's'} marked as read.` });
      await load(1);
      setPage(1);
    } catch (err) {
      toast({ title: 'Could not mark all as read', description: errorMessage(err), variant: 'destructive' });
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div>
      <PageHeader
        title="Notifications"
        description="System notices and announcements for your organization."
        actions={
          <div className="flex items-center gap-2">
            {unreadCount > 0 && (
              <Button variant="outline" onClick={markAllRead}>
                <CheckCheck className="h-4 w-4 mr-1" /> Mark all read ({unreadCount})
              </Button>
            )}
            {canAnnounce && (
              <Button onClick={() => setAnnounceOpen(true)}>
                <Megaphone className="h-4 w-4 mr-1" /> New announcement
              </Button>
            )}
          </div>
        }
      />

      <div className="flex flex-col sm:flex-row sm:items-center gap-2 mb-3">
        <Select value={typeFilter} onValueChange={(v) => { setTypeFilter(v); setPage(1); }}>
          <SelectTrigger className="w-full sm:w-[180px] bg-background" aria-label="Type filter"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All types</SelectItem>
            <SelectItem value="INFO">Info</SelectItem>
            <SelectItem value="WARNING">Warning</SelectItem>
            <SelectItem value="CRITICAL">Critical</SelectItem>
            <SelectItem value="SYNC">Sync</SelectItem>
          </SelectContent>
        </Select>
        <Button variant={unreadOnly ? 'default' : 'outline'} onClick={() => { setUnreadOnly(!unreadOnly); setPage(1); }}>
          <Bell className="h-4 w-4 mr-1" />{unreadOnly ? 'Showing unread only' : 'Unread only'}
        </Button>
      </div>

      {loading ? (
        <Loading rows={5} />
      ) : items.length === 0 ? (
        <EmptyState
          title={unreadOnly ? 'No unread notifications' : 'No notifications yet'}
          description={unreadOnly ? 'You are all caught up.' : 'System notices and announcements will appear here.'}
        />
      ) : (
        <div className="space-y-2">
          {items.map((n) => (
            <Card key={n.id} className={n.isRead ? '' : 'border-emerald-300 bg-emerald-50/40'}>
              <CardContent className="p-4 flex items-start gap-3">
                <div className="mt-0.5">{TYPE_ICONS[n.type] ?? <Bell className="h-4 w-4" />}</div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className={`text-sm ${n.isRead ? 'font-medium' : 'font-semibold'}`}>{n.title}</p>
                    <Badge2 tone={n.type === 'CRITICAL' ? 'rose' : n.type === 'WARNING' ? 'amber' : n.type === 'SYNC' ? 'slate' : 'sky'}>{n.type.toLowerCase()}</Badge2>
                    {!n.isRead && <Badge2 tone="green">new</Badge2>}
                    <EmailStatusBadge n={n} />
                  </div>
                  <p className="text-sm text-muted-foreground mt-1 whitespace-pre-wrap">{n.body}</p>
                  <p className="text-xs text-muted-foreground mt-1.5">{formatDate(n.createdAt)}</p>
                </div>
                {!n.isRead && (
                  <Button variant="ghost" size="sm" onClick={() => void markRead(n)}>
                    <CheckCheck className="h-4 w-4 mr-1" /> Mark read
                  </Button>
                )}
              </CardContent>
            </Card>
          ))}
          <PaginationBar page={page} totalPages={totalPages} onPage={setPage} total={total} pageSize={pageSize} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
        </div>
      )}

      {canAnnounce && (
        <DeliveryMethodsCard
          reloadKey={methodsKey}
          onChanged={() => { setMethodsKey((k) => k + 1); void load(1); }}
        />
      )}

      {canAnnounce && (
        <CustomerOrderSmsCard
          reloadKey={methodsKey}
          onChanged={() => { setMethodsKey((k) => k + 1); void load(1); }}
        />
      )}

      <AnnounceDialog open={announceOpen} onOpenChange={setAnnounceOpen} onSaved={() => { setPage(1); void load(1); setMethodsKey((k) => k + 1); }} />
    </div>
  );
}

// ============================== Delivery Methods ==============================

type EventCfg = {
  key: string; label: string; description: string;
  methods: { inApp: boolean; email: boolean };
  defaults: { inApp: boolean; email: boolean };
};

type NotifyConfig = {
  events: EventCfg[];
  emailRecipients: string[];
  smtp: { configured: boolean; host: string | null; from: string | null; requiredVars: string[]; missingVars: string[] };
  orgEmail: string | null;
  customerSms?: {
    enabled: boolean;
    events: { key: string; label: string; on: boolean }[];
    sms: { configured: boolean; senderId: string | null; requiredVars: string[]; missingVars: string[] };
  };
};

function DeliveryMethodsCard({ reloadKey, onChanged }: { reloadKey: number; onChanged: () => void }) {
  const { toast } = useToast();
  const [cfg, setCfg] = useState<NotifyConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [recipientsText, setRecipientsText] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await apiGet<NotifyConfig>('/api/notifications/config');
      setCfg(d);
      setRecipientsText(d.emailRecipients.join(', '));
    } catch (err) {
      toast({ title: 'Could not load delivery methods', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load, reloadKey]);

  const setEventMethod = (key: string, field: 'inApp' | 'email', value: boolean) => {
    setCfg((c) => c ? { ...c, events: c.events.map((e) => (e.key === key ? { ...e, methods: { ...e.methods, [field]: value } } : e)) } : c);
  };

  const save = async () => {
    if (!cfg) return;
    if (saving) return;
    setSaving(true);
    try {
      const recipients = recipientsText
        .split(/[,;\n]/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      const bad = recipients.filter((a) => !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(a));
      if (bad.length > 0) {
        toast({ title: 'Invalid email address', description: `Check: ${bad.slice(0, 3).join(', ')}`, variant: 'destructive' });
        setSaving(false);
        return;
      }
      await apiPatch('/api/notifications/config', {
        events: Object.fromEntries(cfg.events.map((e) => [e.key, e.methods])),
        emailRecipients: recipients,
      });
      toast({ title: 'Delivery methods saved', description: 'New events will use these methods immediately.' });
      await load();
      onChanged();
    } catch (err) {
      toast({ title: 'Could not save', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const sendTest = async () => {
    if (testing) return;
    setTesting(true);
    try {
      const d = await apiPost<{ summary: string; email: { status: string; error?: string; recipients: string[] } }>('/api/notifications/send-test');
      const ok = d.email.status === 'SENT' || d.email.status === 'NO_RECIPIENTS' || d.email.status === 'NOT_CONFIGURED';
      toast({
        title: ok ? 'Test dispatch complete' : 'Test email failed',
        description: d.summary,
        variant: !ok ? 'destructive' : undefined,
      });
      onChanged();
    } catch (err) {
      toast({ title: 'Test failed', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setTesting(false);
    }
  };

  if (loading) return <Loading rows={3} />;

  return (
    <Card className="mt-4">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium flex items-center gap-2">
          <Settings2 className="h-4 w-4" /> Delivery Methods
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Honest SMTP status banner */}
        {cfg?.smtp.configured ? (
          <div className="flex items-center gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
            <p className="text-xs text-emerald-900">
              Email (SMTP) is configured{cfg.smtp.host ? ` — ${cfg.smtp.host}` : ''}. Send tests or real events to confirm deliverability.
            </p>
          </div>
        ) : (
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5">
            <XCircle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" aria-hidden />
            <p className="text-xs text-amber-900">
              Email (SMTP) is <strong>not configured</strong> yet — email attempts will honestly report
              {' '}NOT_CONFIGURED and nothing is sent. Set the environment variables{' '}
              <code className="font-mono text-[11px]">{(cfg?.smtp.missingVars ?? ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS']).join(', ')}</code>{' '}
              (Vercel → Project → Settings → Environment Variables), redeploy, and test here. In-app notifications work regardless.
            </p>
          </div>
        )}

        {/* Per-event toggles */}
        <div className="rounded-lg border divide-y">
          {cfg?.events.map((e) => (
            <div key={e.key} className="flex flex-col sm:flex-row sm:items-center gap-3 px-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{e.label}</p>
                <p className="text-xs text-muted-foreground">{e.description}</p>
              </div>
              <div className="flex items-center gap-5 shrink-0">
                <div className="flex items-center gap-2">
                  <Label htmlFor={`ev-inapp-${e.key}`} className="text-xs text-muted-foreground">In-app</Label>
                  <Switch
                    id={`ev-inapp-${e.key}`}
                    checked={e.methods.inApp}
                    onCheckedChange={(v) => setEventMethod(e.key, 'inApp', v)}
                    aria-label={`${e.label} in-app notifications`}
                  />
                </div>
                <div className="flex items-center gap-2">
                  <Label htmlFor={`ev-email-${e.key}`} className="text-xs text-muted-foreground">Email</Label>
                  <Switch
                    id={`ev-email-${e.key}`}
                    checked={e.methods.email}
                    onCheckedChange={(v) => setEventMethod(e.key, 'email', v)}
                    aria-label={`${e.label} email notifications`}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Recipients */}
        <Field
          label="Email recipients"
          hint="Comma-separated addresses that receive email notifications (all events with Email on). Leave empty and email attempts will report NO_RECIPIENTS honestly."
        >
          <Textarea
            rows={2}
            value={recipientsText}
            onChange={(e) => setRecipientsText(e.target.value)}
            placeholder={cfg?.orgEmail ? `e.g. ${cfg.orgEmail}` : 'e.g. manager@example.com, owner@example.com'}
            className="bg-background"
          />
        </Field>

        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => void save()} disabled={saving || !cfg}>
            <CheckCheck className="h-4 w-4 mr-1" />{saving ? 'Saving…' : 'Save methods'}
          </Button>
          <Button variant="outline" onClick={() => void sendTest()} disabled={testing}>
            <SendHorizonal className="h-4 w-4 mr-1" />{testing ? 'Sending…' : 'Send test notification'}
          </Button>
          <p className="text-xs text-muted-foreground">
            The test runs through the same dispatch path as real events and reports exactly what each method did.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

// ============================== Customer Order SMS ==========================

function CustomerOrderSmsCard({ reloadKey, onChanged }: { reloadKey: number; onChanged: () => void }) {
  const { toast } = useToast();
  const [cfg, setCfg] = useState<NotifyConfig['customerSms'] | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testPhone, setTestPhone] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await apiGet<NotifyConfig>('/api/notifications/config');
      setCfg(d.customerSms ?? null);
    } catch (err) {
      toast({ title: 'Could not load customer SMS settings', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load, reloadKey]);

  const setEvent = (key: string, value: boolean) => {
    setCfg((c) => (c ? { ...c, events: c.events.map((e) => (e.key === key ? { ...e, on: value } : e)) } : c));
  };

  const save = async () => {
    if (!cfg || saving) return;
    setSaving(true);
    try {
      await apiPatch('/api/notifications/config', {
        customerSms: {
          enabled: cfg.enabled,
          events: Object.fromEntries(cfg.events.map((e) => [e.key, e.on])),
        },
      });
      toast({
        title: 'Customer SMS settings saved',
        description: cfg.enabled
          ? 'Lifecycle updates now text the customer on every order. Attempts are audit-logged with their real outcome.'
          : 'Customer SMS updates are OFF — no order messages are sent.',
      });
      await load();
      onChanged();
    } catch (err) {
      toast({ title: 'Could not save', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const sendTest = async () => {
    if (testing) return;
    setTesting(true);
    try {
      const d = await apiPost<{ recipient: string; summary: string }>('/api/notifications/customer-sms/send-test', { phone: testPhone });
      toast({ title: 'Test SMS sent', description: d.summary });
      onChanged();
    } catch (err) {
      toast({ title: 'Test SMS not sent', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setTesting(false);
    }
  };

  if (loading) return <Loading rows={3} />;

  return (
    <Card className="mt-4">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium flex items-center gap-2">
          <MessageSquare className="h-4 w-4" /> Customer Order SMS
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-xs text-muted-foreground">
          When enabled, customers receive a text message on the phone number they gave — at each step of their order
          (using the same lifecycle the staff queue follows). Delivery details (pickup branch / delivery address) are
          included where they matter.
        </p>

        {/* Honest gateway banner */}
        {cfg?.sms.configured ? (
          <div className="flex items-center gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
            <p className="text-xs text-emerald-900">
              SMS gateway is configured{cfg.sms.senderId ? <> — sender <code className="font-mono text-[11px]">{cfg.sms.senderId}</code></> : ''}. Send a test below to confirm deliverability.
            </p>
          </div>
        ) : (
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5">
            <XCircle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" aria-hidden />
            <p className="text-xs text-amber-900">
              The SMS gateway is <strong>not configured</strong> yet — lifecycle attempts will honestly report
              {' '}NOT_CONFIGURED and nothing is sent (each attempt is still audit-logged). Set{' '}
              <code className="font-mono text-[11px]">{(cfg?.sms.missingVars ?? ['SMS_API_KEY', 'SMS_SENDER_ID']).join(', ')}</code>{' '}
              (Vercel → Project → Settings → Environment Variables), redeploy, and send a test here. Arkesel-shaped
              gateways are supported; an alternate endpoint can be set with <code className="font-mono text-[11px]">SMS_API_URL</code>.
            </p>
          </div>
        )}

        {/* Master switch + per-event toggles */}
        <div className="rounded-lg border divide-y">
          <div className="flex items-center gap-3 px-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">Send customers order updates</p>
              <p className="text-xs text-muted-foreground">The master switch — no order SMS is sent while this is off.</p>
            </div>
            <Switch
              checked={cfg?.enabled ?? false}
              onCheckedChange={(v) => setCfg((c) => (c ? { ...c, enabled: v } : c))}
              aria-label="Enable customer order SMS updates"
            />
          </div>
          {cfg?.events.map((e) => (
            <div key={e.key} className="flex flex-col sm:flex-row sm:items-center gap-3 px-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{e.label}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Label htmlFor={`csms-${e.key}`} className="text-xs text-muted-foreground">Text the customer</Label>
                <Switch
                  id={`csms-${e.key}`}
                  checked={e.on}
                  onCheckedChange={(v) => setEvent(e.key, v)}
                  aria-label={`${e.label} customer SMS`}
                />
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => void save()} disabled={saving || !cfg}>
            <CheckCheck className="h-4 w-4 mr-1" />{saving ? 'Saving…' : 'Save customer SMS settings'}
          </Button>
          <div className="flex items-center gap-2">
            <Input
              value={testPhone}
              onChange={(e) => setTestPhone(e.target.value)}
              placeholder="Your phone, e.g. 024 123 4567"
              className="w-48 bg-background"
              aria-label="Test SMS recipient phone"
            />
            <Button variant="outline" onClick={() => void sendTest()} disabled={testing || !testPhone.trim()}>
              <SendHorizonal className="h-4 w-4 mr-1" />{testing ? 'Sending…' : 'Send test SMS'}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Real order attempts are recorded in the Audit Log with their honest outcome; a refused test reports exactly
            why it was refused. Nothing is ever pretended to be sent.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

function AnnounceDialog({ open, onOpenChange, onSaved }: {
  open: boolean; onOpenChange: (o: boolean) => void; onSaved: () => void;
}) {
  const { toast } = useToast();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [type, setType] = useState('INFO');
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (open) { setTitle(''); setBody(''); setType('INFO'); } }, [open]);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const d = await apiPost<{ emailStatus: string }>('/api/notifications', { title, body, type });
      const emailNote = d.emailStatus === 'off' ? '' : ` Email: ${d.emailStatus.toLowerCase()}.`;
      toast({ title: 'Announcement posted', description: `It is now visible to everyone with notification access.${emailNote}` });
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toast({ title: 'Could not post announcement', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={open} onOpenChange={onOpenChange}
      title="New announcement"
      description="Posts an organization-wide notification using the delivery methods configured below the list."
      footer={
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy || title.length < 3 || body.length < 3}>{busy ? 'Posting…' : 'Post announcement'}</Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label="Title" required>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Month-end stock count" maxLength={160} />
        </Field>
        <Field label="Message" required>
          <Textarea rows={4} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write the announcement…" maxLength={2000} />
        </Field>
        <Field label="Type" required>
          <Select value={type} onValueChange={setType}>
            <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="INFO">Info</SelectItem>
              <SelectItem value="WARNING">Warning</SelectItem>
              <SelectItem value="CRITICAL">Critical</SelectItem>
            </SelectContent>
          </Select>
        </Field>
      </div>
    </FormDialog>
  );
}
