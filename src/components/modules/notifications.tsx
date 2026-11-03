'use client';
// Repent Enterprise — notifications: org-wide notices with unread highlighting,
// type filter, per-item and mark-all read. Announcements can be posted by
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent } from '@/components/ui/card';
import { FormDialog, Field } from '../app/shared';
import { useToast } from '@/hooks/use-toast';
import { Bell, CheckCheck, Megaphone, Info, AlertTriangle, Siren, RefreshCw } from 'lucide-react';

type NotificationRow = {
  id: string; title: string; body: string; type: string;
  link: string | null; isRead: boolean; createdAt: string;
};

const TYPE_ICONS: Record<string, React.ReactNode> = {
  INFO: <Info className="h-4 w-4 text-sky-600" />,
  WARNING: <AlertTriangle className="h-4 w-4 text-amber-600" />,
  CRITICAL: <Siren className="h-4 w-4 text-rose-600" />,
  SYNC: <RefreshCw className="h-4 w-4 text-violet-600" />,
};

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
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (open) { setTitle(''); setBody(''); setType('INFO'); } }, [open]);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await apiPost('/api/notifications', { title, body, type });
      toast({ title: 'Announcement posted', description: 'It is now visible to everyone with notification access.' });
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
      description="Posts an organization-wide notification."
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
