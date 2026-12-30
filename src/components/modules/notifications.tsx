'use client';
// Repent Enterprise — notifications: the org-wide notice feed with unread
// highlighting, type filter, per-item and mark-all read, email/SMS delivery
// status per row, and announcements posted by settings managers. The
// notification *settings* (delivery methods, daily digest, customer SMS) live
// on the Settings page — Settings → Notifications (the pointer card below the
// feed deep-links there). History is retained (no delete).
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useState } from 'react';
import { apiGet, apiPatch, apiPost, errorMessage, qs } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import { PageHeader, Loading, EmptyState, formatDate, Badge2, PaginationBar } from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent } from '@/components/ui/card';
import { FormDialog, Field } from '../app/shared';
import { useToast } from '@/hooks/use-toast';
import {
  Bell, CheckCheck, Megaphone, Info, AlertTriangle, Siren, RefreshCw, Mail, MailX,
  Settings2, ExternalLink, Smartphone,
} from 'lucide-react';

type NotificationRow = {
  id: string; title: string; body: string; type: string;
  event: string | null; link: string | null; isRead: boolean;
  emailStatus: string | null; emailError: string | null;
  smsStatus: string | null; smsError: string | null;
  createdAt: string;
};

const TYPE_ICONS: Record<string, React.ReactNode> = {
  INFO: <Info className="h-4 w-4 text-sky-600" />,
  WARNING: <AlertTriangle className="h-4 w-4 text-amber-600" />,
  CRITICAL: <Siren className="h-4 w-4 text-rose-600" />,
  SYNC: <RefreshCw className="h-4 w-4 text-violet-600" />,
};

/** Task 60 — the honest per-row SMS outcome badge (mirrors EmailStatusBadge). */
function SmsStatusBadge({ n }: { n: NotificationRow }) {
  if (!n.smsStatus) return null;
  const map: Record<string, { tone: 'green' | 'rose' | 'amber' | 'slate' | 'sky'; icon: React.ReactNode; label: string }> = {
    SENT: { tone: 'green', icon: <Smartphone className="h-3 w-3 mr-1 inline" />, label: 'SMS sent' },
    DELIVERED: { tone: 'green', icon: <Smartphone className="h-3 w-3 mr-1 inline" />, label: 'SMS delivered' },
    QUEUED: { tone: 'sky', icon: <Smartphone className="h-3 w-3 mr-1 inline" />, label: 'SMS queued' },
    RETRYING: { tone: 'amber', icon: <Smartphone className="h-3 w-3 mr-1 inline" />, label: 'SMS retrying' },
    FAILED: { tone: 'rose', icon: <Smartphone className="h-3 w-3 mr-1 inline" />, label: 'SMS failed' },
    DEAD: { tone: 'rose', icon: <Smartphone className="h-3 w-3 mr-1 inline" />, label: 'SMS dead-letter' },
    NOT_CONFIGURED: { tone: 'amber', icon: <Smartphone className="h-3 w-3 mr-1 inline" />, label: 'SMS not configured' },
    NO_RECIPIENTS: { tone: 'amber', icon: <Smartphone className="h-3 w-3 mr-1 inline" />, label: 'SMS: no recipients' },
    INVALID_PHONE: { tone: 'amber', icon: <Smartphone className="h-3 w-3 mr-1 inline" />, label: 'SMS: invalid phone' },
    SKIPPED: { tone: 'slate', icon: <Smartphone className="h-3 w-3 mr-1 inline" />, label: 'SMS: skipped' },
  };
  const cfg = map[n.smsStatus] ?? { tone: 'slate' as const, icon: <Smartphone className="h-3 w-3 mr-1 inline" />, label: `SMS: ${n.smsStatus.toLowerCase()}` };
  return (
    <Badge2 tone={cfg.tone} title={n.smsError ?? undefined}>
      {cfg.icon}{cfg.label}
    </Badge2>
  );
}

/** Task 60 — open a notification link: SPA hash links (#view) navigate the
 *  app; external http(s) links open in a new tab. Shared by bell + module. */
export function openNotificationLink(link: string, setView: (v: string) => void) {
  if (/^https?:\/\//i.test(link)) {
    window.open(link, '_blank', 'noopener,noreferrer');
    return;
  }
  const view = link.replace(/^#\/?/, '').replace(/\/$/, '');
  if (view) setView(view);
}

function EmailStatusBadge({ n }: { n: NotificationRow }) {
  if (!n.emailStatus) return null;
  const map: Record<string, { tone: 'green' | 'rose' | 'amber' | 'slate' | 'sky'; icon: React.ReactNode; label: string }> = {
    SENT: { tone: 'green', icon: <Mail className="h-3 w-3 mr-1 inline" />, label: 'Email sent' },
    QUEUED: { tone: 'sky', icon: <Mail className="h-3 w-3 mr-1 inline" />, label: 'Email queued' },
    RETRYING: { tone: 'amber', icon: <Mail className="h-3 w-3 mr-1 inline" />, label: 'Email retrying' },
    FAILED: { tone: 'rose', icon: <MailX className="h-3 w-3 mr-1 inline" />, label: 'Email failed' },
    DEAD: { tone: 'rose', icon: <MailX className="h-3 w-3 mr-1 inline" />, label: 'Email dead-letter' },
    NOT_CONFIGURED: { tone: 'amber', icon: <MailX className="h-3 w-3 mr-1 inline" />, label: 'Email not configured' },
    NO_RECIPIENTS: { tone: 'amber', icon: <MailX className="h-3 w-3 mr-1 inline" />, label: 'Email: no recipients' },
    SKIPPED: { tone: 'slate', icon: <Mail className="h-3 w-3 mr-1 inline" />, label: 'Email: skipped' },
  };
  const cfg = map[n.emailStatus] ?? { tone: 'slate' as const, icon: <Mail className="h-3 w-3 mr-1 inline" />, label: `Email: ${n.emailStatus.toLowerCase()}` };
  return (
    <Badge2 tone={cfg.tone} title={n.emailError ?? undefined}>
      {cfg.icon}{cfg.label}
    </Badge2>
  );
}

export default function NotificationsModule() {
  const { user, setView, setSettingsFocus } = useApp();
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
          <div className="flex flex-wrap items-center gap-2">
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
                    <SmsStatusBadge n={n} />
                  </div>
                  <p className="text-sm text-muted-foreground mt-1 whitespace-pre-wrap">{n.body}</p>
                  <div className="flex items-center gap-3 mt-1.5">
                    <p className="text-xs text-muted-foreground">{formatDate(n.createdAt)}</p>
                    {n.link && (
                      <button
                        type="button"
                        onClick={() => openNotificationLink(n.link!, setView)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 hover:underline"
                        aria-label={`Open ${n.link.startsWith('http') ? 'external link' : 'the related page'} for: ${n.title}`}
                      >
                        <ExternalLink className="h-3 w-3" /> Open
                      </button>
                    )}
                  </div>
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

      {/* The settings live on the Settings page now — deep-link to the right tab. */}
      {canAnnounce && (
        <Card className="mt-4 border-dashed">
          <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">Notification settings have moved</p>
              <p className="text-xs text-muted-foreground">
                Delivery methods (in-app, email, SMS), the daily sales digest and customer order SMS
                are now managed in Settings → Notifications.
              </p>
            </div>
            <Button
              variant="outline"
              className="shrink-0"
              onClick={() => { setSettingsFocus('notifications'); setView('settings'); }}
            >
              <Settings2 className="h-4 w-4 mr-1" /> Open notification settings
            </Button>
          </CardContent>
        </Card>
      )}

      <AnnounceDialog open={announceOpen} onOpenChange={setAnnounceOpen} onSaved={() => { setPage(1); void load(1); }} />
    </div>
  );
}

function AnnounceDialog({ open, onOpenChange, onSaved }: {
  open: boolean; onOpenChange: (o: boolean) => void; onSaved: () => void;
}) {
  const { toast } = useToast();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [type, setType] = useState('INFO');
  const [link, setLink] = useState(''); // Task 60 — optional openable link
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (open) { setTitle(''); setBody(''); setType('INFO'); setLink(''); } }, [open]);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const cleanLink = link.trim();
      if (cleanLink && !/^#[a-z0-9-]+$/i.test(cleanLink) && !/^https?:\/\/.+/i.test(cleanLink)) {
        toast({
          title: 'Invalid link',
          description: 'Use an in-app page like #reports, #inventory or a full https:// URL — or leave it empty.',
          variant: 'destructive',
        });
        setBusy(false);
        return;
      }
      const d = await apiPost<{ emailStatus: string; smsStatus?: string }>('/api/notifications', { title, body, type, ...(cleanLink ? { link: cleanLink } : {}) });
      const emailNote = d.emailStatus === 'off' ? '' : ` Email: ${d.emailStatus.toLowerCase()}.`;
      const smsNote = d.smsStatus && d.smsStatus !== 'off' ? ` SMS: ${d.smsStatus.toLowerCase()}.` : '';
      toast({ title: 'Announcement posted', description: `It is now visible to everyone with notification access.${emailNote}${smsNote}` });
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
      description="Posts an organization-wide notification using the delivery methods configured in Settings → Notifications."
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
        <Field
          label="Link (optional)"
          hint="Where clicking this announcement takes the reader: an in-app page like #reports or #inventory, or a full https:// URL. Leave empty for none."
        >
          <Input
            value={link}
            onChange={(e) => setLink(e.target.value)}
            placeholder="e.g. #reports"
            maxLength={300}
            aria-label="Optional link for the announcement"
          />
        </Field>
      </div>
    </FormDialog>
  );
}
