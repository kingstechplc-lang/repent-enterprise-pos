'use client';
// Repent Enterprise — header notification bell: unread badge + recent-items
// popover (live 60 s poll, never blocks the shell on failure). Developed and
// Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useState } from 'react';
import { useApp, can } from './store';
import { formatDate } from './shared';
import { apiGet, apiPatch } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Bell, CheckCheck, Info, AlertTriangle, Siren, RefreshCw, Megaphone, ExternalLink } from 'lucide-react';

type NotifItem = {
  id: string;
  title: string;
  body: string;
  type: string;
  event: string | null;
  link: string | null; // Task 60 — openable links on notifications
  isRead: boolean;
  createdAt: string;
};

/** Task 60 — open a notification's link: in-app hash links (#view) navigate
 *  the SPA; external http(s) links open in a new tab. */
function openLink(link: string, setView: (v: string) => void) {
  if (/^https?:\/\//i.test(link)) {
    window.open(link, '_blank', 'noopener,noreferrer');
    return;
  }
  const view = link.replace(/^#\/?/, '').replace(/\/$/, '');
  if (view) setView(view);
}

const TYPE_ICONS: Record<string, React.ReactNode> = {
  INFO: <Info className="h-4 w-4 text-sky-600" aria-hidden />,
  WARNING: <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden />,
  CRITICAL: <Siren className="h-4 w-4 text-rose-600" aria-hidden />,
  SYNC: <RefreshCw className="h-4 w-4 text-violet-600" aria-hidden />,
};

export function NotificationBell() {
  const { user, setView } = useApp();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotifItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [busy, setBusy] = useState(false);

  const permitted = Boolean(user && can(user, 'notifications.view'));

  const load = useCallback(async () => {
    try {
      const d = await apiGet<{ items: NotifItem[]; unreadCount: number }>('/api/notifications?pageSize=6');
      setItems(d.items ?? []);
      setUnread(d.unreadCount ?? 0);
    } catch {
      /* silent — the header must never break on a poll failure */
    }
  }, []);

  useEffect(() => {
    if (!permitted) return;
    void load();
    const t = setInterval(() => void load(), 60_000);
    return () => clearInterval(t);
  }, [permitted, load]);

  if (!permitted) return null;

  const markRead = async (n: NotifItem) => {
    if (n.isRead) return;
    try {
      await apiPatch('/api/notifications', { ids: [n.id] });
      void load();
    } catch { /* leave as unread; module retry covers it */ }
  };

  const markAll = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await apiPatch('/api/notifications', { all: true });
      await load();
    } catch { /* silent */ } finally {
      setBusy(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) void load(); }}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={unread > 0 ? `Notifications (${unread} unread)` : 'Notifications'}
          className="relative"
        >
          <Bell className="h-5 w-5 text-muted-foreground" aria-hidden />
          {unread > 0 && (
            <span
              aria-hidden
              className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-600 px-1 text-[10px] font-bold text-white"
            >
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 sm:w-96 p-0" role="dialog" aria-label="Recent notifications">
        <div className="flex items-center justify-between gap-2 px-3 py-2.5 border-b">
          <p className="text-sm font-semibold flex items-center gap-1.5">
            <Bell className="h-4 w-4" aria-hidden /> Notifications
            {unread > 0 && (
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-600 px-1.5 text-[11px] font-bold text-white">
                {unread}
              </span>
            )}
          </p>
          <div className="flex items-center gap-1">
            {unread > 0 && (
              <Button variant="ghost" size="sm" onClick={() => void markAll()} disabled={busy} aria-label="Mark all notifications as read">
                <CheckCheck className="h-4 w-4 mr-1" /> Mark all
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => { setOpen(false); setView('notifications'); }}
            >
              View all
            </Button>
          </div>
        </div>
        <div className="max-h-96 overflow-y-auto" style={{ scrollbarWidth: 'thin' }}>
          {items.length === 0 ? (
            <div className="px-4 py-8 text-center">
              <Megaphone className="h-6 w-6 mx-auto text-muted-foreground mb-2" aria-hidden />
              <p className="text-sm text-muted-foreground">No notifications yet.</p>
              <p className="text-xs text-muted-foreground mt-0.5">System notices and announcements will appear here.</p>
            </div>
          ) : (
            <ul>
              {items.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => {
                      void markRead(n);
                      if (n.link) {
                        setOpen(false);
                        openLink(n.link, setView);
                      }
                    }}
                    aria-label={`${n.isRead ? 'Notification' : 'Unread notification'}: ${n.title}${n.link ? ' — opens the related page' : ''}`}
                    className={`w-full text-left px-3 py-2.5 border-b last:border-b-0 transition-colors hover:bg-muted/50 ${n.isRead ? '' : 'bg-emerald-50/40'}`}
                  >
                    <div className="flex items-start gap-2.5">
                      <span className="mt-0.5 shrink-0">{TYPE_ICONS[n.type] ?? <Bell className="h-4 w-4" aria-hidden />}</span>
                      <div className="min-w-0 flex-1">
                        <p className={`text-sm leading-snug line-clamp-1 ${n.isRead ? 'font-medium' : 'font-semibold'}`}>{n.title}</p>
                        <p className="text-xs text-muted-foreground line-clamp-2 mt-0.5">{n.body}</p>
                        <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground mt-1">
                          <time>{formatDate(n.createdAt)}</time>
                          {n.link && (
                            <span className="inline-flex items-center gap-0.5 font-semibold text-emerald-700">
                              <ExternalLink className="h-3 w-3" aria-hidden /> Open
                            </span>
                          )}
                        </p>
                      </div>
                      {!n.isRead && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-emerald-500" aria-label="Unread" />}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
