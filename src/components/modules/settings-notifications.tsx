'use client';
// Repent Enterprise — notification settings, the Settings-page home (moved from
// the Notifications page per the owner's request): the admin Delivery Methods
// card (per-event In-app / Email / SMS toggles + recipients + live test), the
// Daily Sales Digest (owner-chosen time + channels + send-now) and Customer
// Order SMS (lifecycle texts + per-event toggles + test). One shared config
// fetch feeds all three cards and reloads after every save so they never drift
// out of sync. Honest banners show the real SMTP / SMS gateway / sweep states —
// nothing is ever pretended to be sent.
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useState } from 'react';
import { apiGet, apiPatch, apiPost, errorMessage } from '@/lib/api-client';
import { Loading, EmptyState, Field } from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import {
  Settings2, CheckCheck, SendHorizonal, Mail, MailX, CheckCircle2, XCircle,
  MessageSquare, CalendarClock, Smartphone as SmsIcon,
} from 'lucide-react';

export type EventCfg = {
  key: string; label: string; description: string;
  methods: { inApp: boolean; email: boolean; sms: boolean };
  defaults: { inApp: boolean; email: boolean; sms: boolean };
};

export type NotifyConfig = {
  events: EventCfg[];
  emailRecipients: string[];
  // Task 60 — the admin SMS channel + the scheduled daily sales digest.
  smsRecipients: string[];
  digest?: {
    enabled: boolean; time: string; sms: boolean; email: boolean;
    configured: { sms: boolean; smtp: boolean; sweepArmed: boolean };
  };
  smtp: { configured: boolean; host: string | null; from: string | null; requiredVars: string[]; missingVars: string[] };
  orgEmail: string | null;
  customerSms?: {
    enabled: boolean;
    emailEnabled?: boolean; // Task 81 — the email channel alongside SMS
    events: { key: string; label: string; on: boolean; emailOn?: boolean }[];
    sms: { configured: boolean; senderId: string | null; requiredVars: string[]; missingVars: string[] };
    smtp?: { configured: boolean; requiredVars: string[] };
  };
};

/** The Settings → Notifications section: loads the notification config ONCE,
 * feeds all three cards, and reloads after every save (one fetch, one truth).
 * A save in any card refreshes the shared config the others derive from. */
export default function NotificationSettingsSection() {
  const [cfg, setCfg] = useState<NotifyConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setCfg(await apiGet<NotifyConfig>('/api/notifications/config'));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load, reloadKey]);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  if (loading) return <Loading rows={6} />;
  if (error || !cfg) {
    return (
      <EmptyState
        title="Notification settings unavailable"
        description={error ?? 'Could not load the notification configuration.'}
        action={<Button onClick={reload}>Try again</Button>}
      />
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Who gets told, how, and when — the channels for system events, your daily sales summary,
        and the texts customers receive about their orders.
      </p>
      <DeliveryMethodsCard cfg={cfg} onChanged={reload} />
      <DailyDigestCard cfg={cfg} onChanged={reload} />
      <CustomerOrderSmsCard cfg={cfg} onChanged={reload} />
    </div>
  );
}

// ============================== Delivery Methods ==============================

function DeliveryMethodsCard({ cfg, onChanged }: { cfg: NotifyConfig; onChanged: () => void }) {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [events, setEvents] = useState<EventCfg[]>(cfg.events);
  const [recipientsText, setRecipientsText] = useState(cfg.emailRecipients.join(', '));
  const [phonesText, setPhonesText] = useState((cfg.smsRecipients ?? []).join(', ')); // Task 60 — SMS recipients

  // Re-derive editable state whenever the shared config reloads (TaxCard pattern).
  const [prevCfg, setPrevCfg] = useState(cfg);
  if (prevCfg !== cfg) {
    setPrevCfg(cfg);
    setEvents(cfg.events);
    setRecipientsText(cfg.emailRecipients.join(', '));
    setPhonesText((cfg.smsRecipients ?? []).join(', '));
  }

  const setEventMethod = (key: string, field: 'inApp' | 'email' | 'sms', value: boolean) => {
    setEvents((list) => list.map((e) => (e.key === key ? { ...e, methods: { ...e.methods, [field]: value } } : e)));
  };

  const save = async () => {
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
      const phones = phonesText.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);
      await apiPatch('/api/notifications/config', {
        events: Object.fromEntries(events.map((e) => [e.key, e.methods])),
        emailRecipients: recipients,
        smsRecipients: phones,
      });
      toast({ title: 'Delivery methods saved', description: 'New events will use these methods immediately.' });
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
      const d = await apiPost<{ summary: string; email: { status: string; error?: string; recipients: string[] }; sms: { status: string; error?: string; recipients: string[] } }>('/api/notifications/send-test');
      const okChannel = (s: string) => ['SENT', 'QUEUED', 'DELIVERED', 'NO_RECIPIENTS', 'NOT_CONFIGURED', 'SKIPPED'].includes(s);
      const ok = okChannel(d.email.status) || okChannel(d.sms.status);
      toast({
        title: ok ? 'Test dispatch complete' : 'Test delivery failed',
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

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium flex items-center gap-2">
          <Settings2 className="h-4 w-4" /> Delivery Methods
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Honest SMTP status banner */}
        {cfg.smtp.configured ? (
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
              <code className="font-mono text-[11px]">{(cfg.smtp.missingVars ?? ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS']).join(', ')}</code>{' '}
              (Vercel → Project → Settings → Environment Variables), redeploy, and test here. In-app notifications work regardless.
            </p>
          </div>
        )}

        {/* Honest SMS gateway banner (Task 60 — the admin SMS channel) */}
        {cfg.customerSms?.sms.configured ? (
          <div className="flex items-center gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
            <p className="text-xs text-emerald-900">
              SMS is configured{cfg.customerSms.sms.senderId ? <> — sender <code className="font-mono text-[11px]">{cfg.customerSms.sms.senderId}</code></> : ''}. Texts are sent to the phone numbers below for every event with SMS on.
            </p>
          </div>
        ) : (
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5">
            <XCircle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" aria-hidden />
            <p className="text-xs text-amber-900">
              The SMS gateway is <strong>not configured</strong> yet — SMS attempts will honestly report
              {' '}NOT_CONFIGURED and nothing is sent. Set{' '}
              <code className="font-mono text-[11px]">{(cfg.customerSms?.sms.missingVars ?? ['SMS_API_KEY', 'SMS_SENDER_ID']).join(', ')}</code>{' '}
              (Vercel → Project → Settings → Environment Variables), redeploy, and send a test here.
            </p>
          </div>
        )}

        {/* Per-event toggles — In-app / Email / SMS */}
        <div className="rounded-lg border divide-y">
          {events.map((e) => (
            <div key={e.key} className="flex flex-col sm:flex-row sm:items-center gap-3 px-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{e.label}</p>
                <p className="text-xs text-muted-foreground">{e.description}</p>
              </div>
              <div className="grid grid-cols-3 gap-2 sm:flex sm:items-center sm:gap-5 shrink-0">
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
                <div className="flex items-center gap-2">
                  <Label htmlFor={`ev-sms-${e.key}`} className="text-xs text-muted-foreground">SMS</Label>
                  <Switch
                    id={`ev-sms-${e.key}`}
                    checked={e.methods.sms}
                    onCheckedChange={(v) => setEventMethod(e.key, 'sms', v)}
                    aria-label={`${e.label} SMS notifications`}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Recipients — email */}
        <Field
          label="Email recipients"
          hint="Comma-separated addresses that receive email notifications (all events with Email on). Leave empty and email attempts will report NO_RECIPIENTS honestly."
        >
          <Textarea
            rows={2}
            value={recipientsText}
            onChange={(e) => setRecipientsText(e.target.value)}
            placeholder={cfg.orgEmail ? `e.g. ${cfg.orgEmail}` : 'e.g. manager@example.com, owner@example.com'}
            className="bg-background"
          />
        </Field>

        {/* Recipients — SMS phones (Task 60) */}
        <Field
          label="SMS recipients"
          hint="Comma-separated Ghana phone numbers that receive a text for every event with SMS on (e.g. 024 123 4567 or +233 24 123 4567 — normalized on save). Leave empty and SMS attempts will report NO_RECIPIENTS honestly."
        >
          <Textarea
            rows={2}
            value={phonesText}
            onChange={(e) => setPhonesText(e.target.value)}
            placeholder="e.g. 024 123 4567, 020 987 6543"
            className="bg-background"
            aria-label="SMS recipient phone numbers"
          />
        </Field>

        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => void save()} disabled={saving}>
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

// =========================== Daily Sales Digest (Task 60) ====================

/** The owner's scheduled summary lever: enable + choose the daily time and
 *  which outbound channels (SMS / email) push it to her. The summary is also
 *  always recorded in the notifications list itself. Honest banners show the
 *  real gateway/mail statuses + whether the end-of-day server sweep is armed. */
function DailyDigestCard({ cfg, onChanged }: { cfg: NotifyConfig; onChanged: () => void }) {
  const { toast } = useToast();
  const [digest, setDigest] = useState<NonNullable<NotifyConfig['digest']>>(cfg.digest ?? {
    enabled: false, time: '20:30', sms: false, email: false,
    configured: { sms: false, smtp: false, sweepArmed: false },
  });
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);

  // Re-derive editable state whenever the shared config reloads (TaxCard pattern).
  const [prevCfg, setPrevCfg] = useState(cfg);
  if (prevCfg !== cfg) {
    setPrevCfg(cfg);
    setDigest(cfg.digest ?? {
      enabled: false, time: '20:30', sms: false, email: false,
      configured: { sms: false, smtp: false, sweepArmed: false },
    });
  }

  const patch = (fields: Partial<NonNullable<NotifyConfig['digest']>>) => {
    setDigest((c) => ({ ...c, ...fields }));
  };

  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await apiPatch('/api/notifications/config', {
        digest: { enabled: digest.enabled, time: digest.time, sms: digest.sms, email: digest.email },
      });
      toast({
        title: 'Daily digest saved',
        description: digest.enabled
          ? `The sales summary will be recorded (and pushed to the channels you chose) every day at ${digest.time} Ghana time.`
          : 'The daily sales digest is OFF.',
      });
      onChanged();
    } catch (err) {
      toast({ title: 'Could not save', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const sendNow = async () => {
    if (sending) return;
    setSending(true);
    try {
      const d = await apiPost<{ sent: boolean; summary: string }>('/api/notifications/digest/send-now');
      toast({ title: d.sent ? 'Digest delivered' : 'Digest not sent', description: d.summary });
      onChanged();
    } catch (err) {
      toast({ title: 'Could not send the digest', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSending(false);
    }
  };

  const smsCount = cfg.smsRecipients?.length ?? 0;
  const emailCount = cfg.emailRecipients.length;

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium flex items-center gap-2">
          <CalendarClock className="h-4 w-4" /> Daily Sales Digest
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-xs text-muted-foreground">
          A once-a-day summary of the sales made — in-store takings and returns, online orders and the combined net —
          recorded in your notifications and pushed to the channels you choose, at the time you set (Ghana time).
        </p>

        <div className="rounded-lg border divide-y">
          <div className="flex items-center gap-3 px-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">Send me a daily sales summary</p>
              <p className="text-xs text-muted-foreground">One digest per day — delivered at the chosen time while you are in the app, with an end-of-day server sweep as backup.</p>
            </div>
            <Switch
              checked={digest.enabled}
              onCheckedChange={(v) => patch({ enabled: v })}
              aria-label="Enable the daily sales digest"
            />
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 px-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">Time of day</p>
              <p className="text-xs text-muted-foreground">Ghana time (24-hour). At or after this moment the digest fires once.</p>
            </div>
            <Input
              type="time"
              value={digest.time}
              onChange={(e) => patch({ time: e.target.value })}
              className="w-32 bg-background shrink-0"
              aria-label="Daily digest time (Ghana, 24-hour)"
            />
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 px-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">Push it to my phone and inbox</p>
              <p className="text-xs text-muted-foreground">
                The summary is always recorded in the notifications list. SMS goes to {smsCount > 0 ? `${smsCount} number${smsCount === 1 ? '' : 's'} in Delivery Methods` : 'no numbers yet — add SMS recipients in Delivery Methods'}; email goes to {emailCount > 0 ? `${emailCount} address${emailCount === 1 ? '' : 'es'} in Delivery Methods` : 'no addresses yet — add email recipients in Delivery Methods'}.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center sm:gap-5 shrink-0">
              <div className="flex items-center gap-2">
                <Label htmlFor="digest-sms" className="text-xs text-muted-foreground flex items-center gap-1"><SmsIcon className="h-3.5 w-3.5" /> SMS</Label>
                <Switch
                  id="digest-sms"
                  checked={digest.sms}
                  onCheckedChange={(v) => patch({ sms: v })}
                  aria-label="Push the daily digest by SMS"
                />
              </div>
              <div className="flex items-center gap-2">
                <Label htmlFor="digest-email" className="text-xs text-muted-foreground flex items-center gap-1"><Mail className="h-3.5 w-3.5" /> Email</Label>
                <Switch
                  id="digest-email"
                  checked={digest.email}
                  onCheckedChange={(v) => patch({ email: v })}
                  aria-label="Push the daily digest by email"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Honest delivery notes */}
        <div className="flex flex-col gap-2">
          {digest.sms && (
            cfg.customerSms?.sms.configured ? (
              <p className="flex items-center gap-2 text-xs text-emerald-900 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden /> SMS is configured — the digest will text {smsCount > 0 ? `your ${smsCount} saved number${smsCount === 1 ? '' : 's'}` : 'NO numbers (add SMS recipients in Delivery Methods)'}.
              </p>
            ) : (
              <p className="flex items-start gap-2 text-xs text-amber-900 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                <XCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden /> SMS is on but the gateway is not configured — the digest will record the honest NOT_CONFIGURED outcome until <code className="font-mono text-[11px]">{(cfg.customerSms?.sms.missingVars ?? ['SMS_API_KEY', 'SMS_SENDER_ID']).join(', ')}</code> are set.
              </p>
            )
          )}
          <p className={`flex items-start gap-2 text-xs rounded-lg border px-3 py-2 ${digest.configured?.sweepArmed ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
            {digest.configured?.sweepArmed ? <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden /> : <XCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden />}
            {digest.configured?.sweepArmed
              ? 'The end-of-day server sweep (23:58) is armed — the digest goes out even on days nobody opens the app.'
              : 'The end-of-day server sweep is not armed yet: set CRON_SECRET in Vercel → Project → Settings → Environment Variables to guarantee delivery on days nobody is signed in. Until then the digest fires while you (or any staff) are in the app.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => void save()} disabled={saving}>
            <CheckCheck className="h-4 w-4 mr-1" />{saving ? 'Saving…' : 'Save digest settings'}
          </Button>
          <Button variant="outline" onClick={() => void sendNow()} disabled={sending || !digest.enabled}>
            <SendHorizonal className="h-4 w-4 mr-1" />{sending ? 'Sending…' : 'Send today’s digest now'}
          </Button>
          <p className="text-xs text-muted-foreground">
            “Send now” runs the same path with today’s live numbers — and stands in for today’s scheduled run (one digest per day).
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

// ============================== Customer Order Notifications ==================

function CustomerOrderSmsCard({ cfg, onChanged }: { cfg: NotifyConfig; onChanged: () => void }) {
  const { toast } = useToast();
  const [csms, setCsms] = useState<NonNullable<NotifyConfig['customerSms']>>(cfg.customerSms ?? {
    enabled: false, emailEnabled: false, events: [], sms: { configured: false, senderId: null, requiredVars: [], missingVars: [] },
  });
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testPhone, setTestPhone] = useState('');

  // Re-derive editable state whenever the shared config reloads (TaxCard pattern).
  const [prevCfg, setPrevCfg] = useState(cfg);
  if (prevCfg !== cfg) {
    setPrevCfg(cfg);
    setCsms(cfg.customerSms ?? {
      enabled: false, emailEnabled: false, events: [], sms: { configured: false, senderId: null, requiredVars: [], missingVars: [] },
    });
  }

  const setEvent = (key: string, value: boolean) => {
    setCsms((c) => ({ ...c, events: c.events.map((e) => (e.key === key ? { ...e, on: value } : e)) }));
  };
  const setEmailEvent = (key: string, value: boolean) => {
    setCsms((c) => ({ ...c, events: c.events.map((e) => (e.key === key ? { ...e, emailOn: value } : e)) }));
  };

  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await apiPatch('/api/notifications/config', {
        customerSms: {
          enabled: csms.enabled,
          events: Object.fromEntries(csms.events.map((e) => [e.key, e.on])),
          emailEnabled: csms.emailEnabled === true,
          emailEvents: Object.fromEntries(csms.events.map((e) => [e.key, e.emailOn === true])),
        },
      });
      toast({
        title: 'Customer order notification settings saved',
        description: csms.enabled || csms.emailEnabled
          ? 'Lifecycle updates now reach the customer on the enabled channel(s), with delivery retries and honest history in Communication.'
          : 'Customer order notifications are OFF — no order messages are sent.',
      });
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

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium flex items-center gap-2">
          <MessageSquare className="h-4 w-4" /> Customer Order Notifications
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-xs text-muted-foreground">
          When enabled, customers are notified on the channels you choose — at each step of their order
          (using the same lifecycle the staff queue follows). SMS goes to the phone number they gave;
          email goes to the address they gave (guest orders that included one). Delivery details
          (pickup branch / delivery address) are included where they matter.
        </p>

        {/* Honest gateway banner */}
        {csms.sms.configured ? (
          <div className="flex items-center gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
            <p className="text-xs text-emerald-900">
              SMS gateway is configured{csms.sms.senderId ? <> — sender <code className="font-mono text-[11px]">{csms.sms.senderId}</code></> : ''}. Send a test below to confirm deliverability.
            </p>
          </div>
        ) : (
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5">
            <XCircle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" aria-hidden />
            <p className="text-xs text-amber-900">
              The SMS gateway is <strong>not configured</strong> yet — lifecycle attempts will honestly report
              {' '}NOT_CONFIGURED and nothing is sent (each attempt is still audit-logged). Set{' '}
              <code className="font-mono text-[11px]">{(csms.sms.missingVars ?? ['SMS_API_KEY', 'SMS_SENDER_ID']).join(', ')}</code>{' '}
              (Vercel → Project → Settings → Environment Variables), redeploy, and send a test here. Arkesel-shaped
              gateways are supported; an alternate endpoint can be set with <code className="font-mono text-[11px]">SMS_API_URL</code>.
            </p>
          </div>
        )}

        {/* Master switches + per-event toggles */}
        <div className="rounded-lg border divide-y">
          <div className="flex items-center gap-3 px-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">Text customers about their orders (SMS)</p>
              <p className="text-xs text-muted-foreground">The SMS master switch — no order text is sent while this is off.</p>
            </div>
            <Switch
              checked={csms.enabled}
              onCheckedChange={(v) => setCsms((c) => ({ ...c, enabled: v }))}
              aria-label="Enable customer order SMS updates"
            />
          </div>
          <div className="flex items-center gap-3 px-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">Email customers about their orders</p>
              <p className="text-xs text-muted-foreground">
                The email master switch — needs SMTP configured and an email address on the order.
              </p>
            </div>
            <Switch
              checked={csms.emailEnabled === true}
              onCheckedChange={(v) => setCsms((c) => ({ ...c, emailEnabled: v }))}
              aria-label="Enable customer order email updates"
            />
          </div>
          {csms.events.map((e) => (
            <div key={e.key} className="flex flex-col sm:flex-row sm:items-center gap-3 px-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{e.label}</p>
              </div>
              <div className="flex items-center gap-4 shrink-0">
                <div className="flex items-center gap-2">
                  <Label htmlFor={`csms-${e.key}`} className="text-xs text-muted-foreground">SMS</Label>
                  <Switch
                    id={`csms-${e.key}`}
                    checked={e.on}
                    onCheckedChange={(v) => setEvent(e.key, v)}
                    aria-label={`${e.label} customer SMS`}
                  />
                </div>
                <div className="flex items-center gap-2">
                  <Label htmlFor={`csmail-${e.key}`} className="text-xs text-muted-foreground">Email</Label>
                  <Switch
                    id={`csmail-${e.key}`}
                    checked={e.emailOn === true}
                    onCheckedChange={(v) => setEmailEvent(e.key, v)}
                    aria-label={`${e.label} customer email`}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => void save()} disabled={saving}>
            <CheckCheck className="h-4 w-4 mr-1" />{saving ? 'Saving…' : 'Save customer SMS settings'}
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={testPhone}
              onChange={(e) => setTestPhone(e.target.value)}
              placeholder="Your phone, e.g. 024 123 4567"
              className="w-44 shrink-0 bg-background sm:w-48"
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
