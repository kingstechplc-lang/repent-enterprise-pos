'use client';
// Repent Enterprise — offline & sync: device queue status (IndexedDB), manual
// sync, per-item retry/acknowledge, the server-side conflict register with
// resolution notes, plus server-to-server replication administration (branch
// laptop status on local installs; infrastructure + branch devices on the
// cloud hub). Explains the offline policy in plain language.
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiDelete, apiGet, apiPatch, apiPost, errorMessage, qs } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import {
  PageHeader, Loading, EmptyState, formatDate, Badge2, PaginationBar, StatCard, DataTable, type Column,
  SearchInput, Money,
} from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FormDialog, Field, ConfirmDialog } from '../app/shared';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { getQueue, onQueueChange, syncQueue, updateQueued, acknowledgeQueued, type QueuedSale } from '../app/offline';
import { listOfflineTickets, removeOfflineTicket, OFFLINE_TICKET_MAX_AGE_MS, type TicketSummary } from '@/lib/offline-auth';
import {
  CloudOff, RefreshCw, RotateCcw, CheckCheck, AlertTriangle, Info, CloudCog, Plus, Power, Trash2,
  Copy, KeyRound, Server, Smartphone, ArrowUpFromLine, UserCircle2, ShieldCheck, X,
} from 'lucide-react';

type ConflictRow = {
  id: string; clientRef: string; reason: string; payload: unknown;
  status: string; createdAt: string; resolvedAt: string | null; resolution: string | null;
  userName: string | null; branchName: string | null; resolvedByName: string | null;
};

type SyncStatus = {
  mode: 'local' | 'cloud';
  configured: boolean;
  deviceId: string | null; codeTag: string | null; branchId: string | null;
  cloudUrl: string | null;
  status: string;
  bootstrapped: boolean;
  lastSeq: string; lastPushAt: string | null; lastPullAt: string | null; lastSyncAt: string | null;
  lastError: string | null;
  pendingOutbox: number; deadOutbox: number; pendingDeferred: number; deadDeferred: number;
  counts: { pushCount: number; pullCount: number };
};

type DeviceRow = {
  id: string; name: string; codeTag: string; branchId: string | null; branchName: string | null;
  isActive: boolean; lastSeenAt: string | null; lastSeenIp: string | null; createdAt: string;
};

type CreatedDevice = { id: string; name: string; codeTag: string };

const STATE_TONES: Record<string, 'slate' | 'green' | 'amber' | 'rose' | 'sky'> = {
  LOCAL_DRAFT: 'slate', PENDING_SYNC: 'amber', SYNCING: 'sky', SYNCHRONIZED: 'green', CONFLICT: 'rose', REJECTED: 'rose',
};

const DAEMON_TONES: Record<string, { tone: 'green' | 'sky' | 'amber' | 'rose' | 'slate'; label: string }> = {
  IDLE: { tone: 'green', label: 'Up to date' },
  SYNCING: { tone: 'sky', label: 'Syncing…' },
  OFFLINE: { tone: 'amber', label: 'Offline — working locally' },
  ERROR: { tone: 'rose', label: 'Sync error' },
  STANDALONE: { tone: 'slate', label: 'Standalone (no hub configured)' },
};

function queueSummary(queue: QueuedSale[]) {
  const counts: Record<string, number> = {};
  for (const q of queue) counts[q.state] = (counts[q.state] ?? 0) + 1;
  const pending = (counts.PENDING_SYNC ?? 0) + (counts.SYNCING ?? 0);
  return {
    counts,
    pending,
    synced: counts.SYNCHRONIZED ?? 0,
    conflicts: counts.CONFLICT ?? 0,
    rejected: counts.REJECTED ?? 0,
    total: queue.length,
  };
}

export default function SyncModule() {
  const { user, online } = useApp();
  const { toast } = useToast();
  const canResolve = can(user, 'sync.manage');

  const [queue, setQueue] = useState<QueuedSale[]>([]);
  const [syncing, setSyncing] = useState(false);
  // Task 68 — queue explorer filters. The queue lives in IndexedDB on THIS
  // device, so search, state and date filters are pure client-side facts —
  // they keep working through outages, exactly when the queue matters most.
  const [queueSearch, setQueueSearch] = useState('');
  const [queueState, setQueueState] = useState('ALL');
  const [queueFrom, setQueueFrom] = useState('');
  const [queueTo, setQueueTo] = useState('');

  const [conflicts, setConflicts] = useState<ConflictRow[]>([]);
  const [conflictTotal, setConflictTotal] = useState(0);
  const [pendingCount, setPendingCount] = useState(0);
  // Task 68 — the server conflict register gets the same exploring affordance;
  // the API already filters by status server-side, so this is a real query.
  const [conflictStatus, setConflictStatus] = useState('ALL');
  const [conflictPage, setConflictPage] = useState(1);
  const [conflictPageSize, setConflictPageSize] = useState(10);
  const [conflictsLoading, setConflictsLoading] = useState(true);
  const [resolving, setResolving] = useState<ConflictRow | null>(null);

  useEffect(() => {
    void getQueue().then(setQueue);
    return onQueueChange(setQueue);
  }, []);

  const loadConflicts = useCallback(async (p = 1) => {
    setConflictsLoading(true);
    try {
      const d = await apiGet<{ items: ConflictRow[]; total: number; pendingCount: number }>(`/api/sync/conflicts${qs({ page: p, pageSize: conflictPageSize, status: conflictStatus === 'ALL' ? undefined : conflictStatus })}`);
      setConflicts(d.items ?? []);
      setConflictTotal(d.total ?? 0);
      setPendingCount(d.pendingCount ?? 0);
    } catch {
      setConflicts([]);
    } finally {
      setConflictsLoading(false);
    }
  }, [conflictPageSize, conflictStatus]);
  useEffect(() => { void loadConflicts(conflictPage); }, [loadConflicts, conflictPage]);

  const summary = queueSummary(queue);

  // Task 68 — the queue explorer predicate: search across every identity the
  // sale carries (client ref, OFFLINE- code, official RCP- code after sync,
  // customer, cashier, branch, shop, last error), plus state and created-date
  // range. All client-side — the queue is device data.
  const filteredQueue = useMemo(() => {
    const q = queueSearch.trim().toLowerCase();
    const fromTs = queueFrom ? new Date(`${queueFrom}T00:00:00`).getTime() : null;
    const toTs = queueTo ? new Date(`${queueTo}T23:59:59.999`).getTime() : null;
    return queue.filter((it) => {
      if (queueState !== 'ALL' && it.state !== queueState) return false;
      const ts = new Date(it.createdAt).getTime();
      if (fromTs != null && ts < fromTs) return false;
      if (toTs != null && ts > toTs) return false;
      if (q) {
        const lr = it.localReceipt as any;
        const sr = it.serverResult as any;
        const hay = [
          it.id, it.payload?.clientRef,
          lr?.code, lr?.customer?.name, lr?.user?.name, lr?.branch?.name, lr?.storefront?.name,
          sr?.code, sr?.customer?.name,
          it.lastError,
        ].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [queue, queueSearch, queueState, queueFrom, queueTo]);
  const queueFiltersActive = queueSearch.trim() !== '' || queueState !== 'ALL' || queueFrom !== '' || queueTo !== '';
  const clearQueueFilters = () => { setQueueSearch(''); setQueueState('ALL'); setQueueFrom(''); setQueueTo(''); };

  const totalPages = Math.max(1, Math.ceil(conflictTotal / conflictPageSize));

  const syncNow = async () => {
    setSyncing(true);
    try {
      const r = await syncQueue(true);
      if (r.synced > 0) toast({ title: `Synced ${r.synced} sale${r.synced === 1 ? '' : 's'}`, description: r.remaining > 0 ? `${r.remaining} item(s) still pending.` : 'Everything is up to date.' });
      else if (r.failed > 0) toast({ title: 'Sync attempted', description: `${r.failed} item(s) could not sync and will retry with backoff.`, variant: 'destructive' });
      else toast({ title: 'Nothing to sync', description: 'No pending offline sales on this device.' });
    } catch (err) {
      toast({ title: 'Sync failed', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSyncing(false);
      void getQueue().then(setQueue);
    }
  };

  const retryItem = async (item: QueuedSale) => {
    try {
      await updateQueued({ ...item, state: 'PENDING_SYNC', nextAttemptAt: undefined });
      const r = await syncQueue(true);
      toast({ title: 'Retry attempted', description: r.synced > 0 ? 'The sale synced successfully.' : 'Still failing — check the error and connectivity.' });
    } catch (err) {
      toast({ title: 'Retry failed', description: errorMessage(err), variant: 'destructive' });
    } finally {
      void getQueue().then(setQueue);
    }
  };

  return (
    <div>
      <PageHeader
        title="Offline & Sync"
        description="Offline sales queue safely on this device; branch laptops replicate with the head-office server, and conflicts are flagged for review."
      />

      <Tabs defaultValue="queue">
        <TabsList className="shrink-0 max-w-full overflow-x-auto">
          <TabsTrigger value="queue"><Smartphone className="h-4 w-4 mr-1.5" />Device queue</TabsTrigger>
          <TabsTrigger value="signin"><KeyRound className="h-4 w-4 mr-1.5" />Offline sign-in</TabsTrigger>
          <TabsTrigger value="server"><Server className="h-4 w-4 mr-1.5" />Server sync</TabsTrigger>
        </TabsList>

        <TabsContent value="queue">
          {/* Queue sync (browser IndexedDB queue) — moved from the page header into its tab. */}
          <div className="flex justify-end mb-4">
            <Button onClick={() => void syncNow()} disabled={syncing || !online}>
              <RefreshCw className={`h-4 w-4 mr-1 ${syncing ? 'animate-spin' : ''}`} />{syncing ? 'Syncing…' : 'Sync now'}
            </Button>
          </div>

          {!online && (
            <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 flex gap-2">
              <CloudOff className="h-4 w-4 mt-0.5 shrink-0" />
              <span>This device is currently offline. Queued sales will sync automatically once connectivity returns.</span>
            </div>
          )}

          {/* Policy explanation */}
          <Card className="mb-4">
            <CardContent className="p-4 space-y-2 text-sm text-muted-foreground">
              <p className="font-medium text-foreground flex items-center gap-2"><Info className="h-4 w-4" />How offline selling works</p>
              <p>· Only <span className="font-medium text-foreground">cash sales</span> can be completed offline — card, mobile money and bank payments need online verification.</p>
              <p>· Every offline sale carries a unique <span className="font-mono text-xs">clientRef</span>, so retries never create duplicate sales (the server deduplicates on it).</p>
              <p>· Local stock counts are not proof of availability — if stock moved at another branch while you were offline, the sale is recorded as a <span className="font-medium text-foreground">conflict</span> for a manager to review instead of silently overselling.</p>
              <p>· Pending transactions survive reloads; nothing is silently discarded.</p>
            </CardContent>
          </Card>

          {/* Device queue summary */}
          <div className="stagger grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
            <StatCard title="Pending sync" value={summary.pending} icon={<RefreshCw className="h-5 w-5" />} tone={summary.pending > 0 ? 'gold' : 'green'} />
            <StatCard title="Synced (this device)" value={summary.synced} icon={<CheckCheck className="h-5 w-5" />} tone="green" />
            <StatCard title="Rejected" value={summary.rejected} icon={<AlertTriangle className="h-5 w-5" />} tone={summary.rejected > 0 ? 'rose' : 'slate'} />
            <StatCard title="Server conflicts" value={pendingCount} icon={<CloudOff className="h-5 w-5" />} tone={pendingCount > 0 ? 'rose' : 'navy'} />
          </div>

          {/* Task 68 — queue explorer: search across every identity a queued
              sale carries, filter by state (with live counts) and by the day it
              was created. All on-device — the queue keeps working offline. */}
          <Card className="mb-4">
            <CardContent className="p-4 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
              <div className="xl:col-span-2">
                <Label htmlFor="queue-search">Search queue</Label>
                <div className="mt-1.5">
                  <SearchInput value={queueSearch} onChange={setQueueSearch} placeholder="Receipt, client ref, customer, cashier…" />
                </div>
              </div>
              <div>
                <Label htmlFor="queue-state">State</Label>
                <Select value={queueState} onValueChange={setQueueState}>
                  <SelectTrigger id="queue-state" className="mt-1.5 bg-background w-full" aria-label="Queue state filter"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All states ({queue.length})</SelectItem>
                    <SelectItem value="PENDING_SYNC">Pending sync ({summary.counts.PENDING_SYNC ?? 0})</SelectItem>
                    <SelectItem value="SYNCING">Syncing ({summary.counts.SYNCING ?? 0})</SelectItem>
                    <SelectItem value="SYNCHRONIZED">Synced ({summary.counts.SYNCHRONIZED ?? 0})</SelectItem>
                    <SelectItem value="CONFLICT">Conflict ({summary.counts.CONFLICT ?? 0})</SelectItem>
                    <SelectItem value="REJECTED">Rejected ({summary.counts.REJECTED ?? 0})</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="queue-dates">Date range</Label>
                <div className="mt-1.5 flex flex-col sm:flex-row sm:items-center gap-2">
                  <Input id="queue-dates" type="date" className="bg-background" value={queueFrom} max={queueTo || undefined}
                    onChange={(e) => setQueueFrom(e.target.value)} aria-label="Queue from date" />
                  <span className="text-muted-foreground text-sm">→</span>
                  <Input type="date" className="bg-background" value={queueTo} min={queueFrom || undefined}
                    onChange={(e) => setQueueTo(e.target.value)} aria-label="Queue to date" />
                </div>
              </div>
              <div className="flex items-end">
                <Button variant="outline" className="w-full" disabled={!queueFiltersActive} onClick={clearQueueFilters}>
                  <X className="h-3.5 w-3.5 mr-1" />Clear filters
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Device queue table */}
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <h2 className="text-sm font-semibold">Offline queue (this device)</h2>
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {queueFiltersActive
                ? `Showing ${filteredQueue.length} of ${queue.length} queued sale${queue.length === 1 ? '' : 's'}`
                : `${queue.length} sale${queue.length === 1 ? '' : 's'} on this device`}
            </p>
          </div>
          {queue.length === 0 ? (
            <EmptyState title="No offline sales queued" description="Sales made while online are recorded directly on the server." />
          ) : filteredQueue.length === 0 ? (
            <EmptyState title="No queued sales match these filters" description="Adjust the search, state or date range to see the rest of this device's queue." />
          ) : (
            <div className="border rounded-lg overflow-auto mb-6 max-h-96" style={{ scrollbarWidth: 'thin' }}>
              <table className="w-full text-sm">
                <thead className="thead-brand sticky top-0">
                  <tr>
                    <th className="text-left font-medium px-3 py-2.5">Sale</th>
                    <th className="text-left font-medium px-3 py-2.5">Created</th>
                    <th className="text-right font-medium px-3 py-2.5">Amount</th>
                    <th className="text-left font-medium px-3 py-2.5 hidden sm:table-cell">State</th>
                    <th className="text-left font-medium px-3 py-2.5">Attempts</th>
                    <th className="text-left font-medium px-3 py-2.5 hidden md:table-cell">Last error</th>
                    <th className="text-right font-medium px-3 py-2.5">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredQueue.map((q) => (
                    <tr key={q.id} className="border-t">
                      <td className="px-3 py-2.5 min-w-0">
                        <p className="font-mono text-xs truncate">{q.localReceipt?.code ?? q.payload?.clientRef?.slice(0, 13) ?? q.id.slice(0, 13)}</p>
                        <p className="text-xs text-muted-foreground truncate max-w-[200px]">
                          {q.serverResult?.code
                            ? <>→ <span className="font-medium text-foreground">{q.serverResult.code}</span> on server</>
                            : q.localReceipt?.customer?.name ?? q.localReceipt?.user?.name ?? q.localReceipt?.branch?.name ?? '—'}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 text-muted-foreground whitespace-nowrap">{formatDate(q.createdAt)}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-right font-medium tabular-nums">
                        {q.localReceipt?.total != null ? <Money minor={q.localReceipt.total} /> : '—'}
                      </td>
                      <td className="px-3 py-2.5 hidden sm:table-cell"><Badge2 tone={STATE_TONES[q.state] ?? 'slate'}>{q.state.replaceAll('_', ' ').toLowerCase()}</Badge2></td>
                      <td className="px-3 py-2.5 tabular-nums">{q.attempts}</td>
                      <td className="px-3 py-2.5 hidden md:table-cell text-muted-foreground">{q.lastError ?? '—'}</td>
                      <td className="px-3 py-2.5 text-right">
                        <div className="flex items-center justify-end gap-1">
                          {(q.state === 'PENDING_SYNC' || q.state === 'REJECTED' || q.state === 'CONFLICT') && (
                            <Button variant="ghost" size="sm" onClick={() => void retryItem(q)}>
                              <RotateCcw className="h-3.5 w-3.5 mr-1" />Retry
                            </Button>
                          )}
                          {(q.state === 'REJECTED' || q.state === 'CONFLICT' || q.state === 'SYNCHRONIZED') && (
                            <Button variant="ghost" size="sm" onClick={() => { void acknowledgeQueued(q.id).then(() => getQueue().then(setQueue)); }}>
                              <CheckCheck className="h-3.5 w-3.5 mr-1" />Acknowledge
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Server conflicts — Task 68: the status filter is a real server query */}
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <h2 className="text-sm font-semibold">Sync conflicts (server)</h2>
            <Select value={conflictStatus} onValueChange={(v) => { setConflictStatus(v); setConflictPage(1); }}>
              <SelectTrigger className="h-8 w-[170px] text-xs bg-background" aria-label="Conflict status filter"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All statuses</SelectItem>
                <SelectItem value="PENDING">Pending review</SelectItem>
                <SelectItem value="RESOLVED">Resolved</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {!canResolve ? (
            <EmptyState title="Requires sync permission" description="Ask a manager to review conflicts — this is restricted to staff with sync.manage." />
          ) : conflictsLoading ? (
            <Loading rows={3} />
          ) : conflicts.length === 0 ? (
            <EmptyState title="No conflicts recorded" description="When an offline sale cannot be applied (e.g. stock moved while offline), it will appear here for review." />
          ) : (
            <div className="space-y-2">
              {conflicts.map((c) => (
                <Card key={c.id}>
                  <CardContent className="p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-mono text-xs text-muted-foreground truncate max-w-md">{c.clientRef}</p>
                        <p className="text-sm mt-1">{c.reason}</p>
                        <p className="text-xs text-muted-foreground mt-1">
                          {c.userName ?? 'unknown user'}{c.branchName ? ` · ${c.branchName}` : ''} · {formatDate(c.createdAt)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge2 tone={c.status === 'RESOLVED' ? 'green' : 'rose'}>{c.status.toLowerCase()}</Badge2>
                        {c.status === 'PENDING' && (
                          <Button variant="outline" size="sm" onClick={() => setResolving(c)}>
                            <CheckCheck className="h-3.5 w-3.5 mr-1" />Resolve…
                          </Button>
                        )}
                      </div>
                    </div>
                    {c.status === 'RESOLVED' && c.resolution && (
                      <p className="text-sm text-muted-foreground mt-2 border-t pt-2">
                        Resolved by {c.resolvedByName ?? 'manager'}: {c.resolution}
                      </p>
                    )}
                  </CardContent>
                </Card>
              ))}
              <PaginationBar page={conflictPage} totalPages={totalPages} onPage={setConflictPage} total={conflictTotal} pageSize={conflictPageSize} onPageSizeChange={(n) => { setConflictPageSize(n); setConflictPage(1); }} />
            </div>
          )}
        </TabsContent>

        <TabsContent value="signin">
          <OfflineSigninPanel />
        </TabsContent>

        <TabsContent value="server">
          <ServerSyncTab />
        </TabsContent>
      </Tabs>

      <ResolveConflictDialog conflict={resolving} onOpenChange={(o) => !o && setResolving(null)} onSaved={() => void loadConflicts(conflictPage)} />
    </div>
  );
}

/** Server sync tab — adapts to whether THIS installation is a branch replica
 *  (local mode) or the cloud hub. The public status endpoint is polled every
 *  10 seconds while the page is visible so the daemon state stays live. */
function ServerSyncTab() {
  const { user } = useApp();
  const canManage = can(user, 'sync.manage');
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await apiGet<SyncStatus>('/api/sync/status');
      setStatus(d);
    } catch {
      /* keep the last known status */
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [load]);

  if (!loaded) return <Loading rows={4} />;
  if (!status) {
    return (
      <Card>
        <CardContent className="p-4">
          <p className="text-sm text-muted-foreground">Server sync status is unavailable right now — it will retry automatically.</p>
        </CardContent>
      </Card>
    );
  }
  if (status.mode === 'local') {
    return <LocalReplicationPanel status={status} canManage={canManage} onRefresh={() => void load()} />;
  }
  if (!canManage) {
    return (
      <Card>
        <CardContent className="p-4">
          <p className="text-sm text-muted-foreground">Server replication is managed by administrators.</p>
        </CardContent>
      </Card>
    );
  }
  return <CloudReplicationPanel />;
}

/** Local mode — this browser is served by a branch laptop replica: daemon
 *  state, replication queue depths, manual cycle controls and the policy
 *  explainer in plain language. */
function LocalReplicationPanel({ status, canManage, onRefresh }: {
  status: SyncStatus; canManage: boolean; onRefresh: () => void;
}) {
  const { toast } = useToast();
  const [running, setRunning] = useState(false);
  const daemon = DAEMON_TONES[status.status] ?? { tone: 'slate' as const, label: status.status.toLowerCase() };
  const dead = status.deadOutbox + status.deadDeferred;

  const runCycle = async (resetDead: boolean) => {
    if (running) return;
    setRunning(true);
    try {
      const r = await apiPost<{ started: boolean; resetDead?: { outbox: number; deferred: number } }>(
        '/api/sync/run', resetDead ? { resetDead: true } : {},
      );
      if (resetDead && r.resetDead) {
        toast({
          title: 'Retry started',
          description: `${r.resetDead.outbox} upload and ${r.resetDead.deferred} retry row(s) were returned to the queue — the cycle is running now.`,
        });
      } else {
        toast({ title: 'Sync started', description: 'The replication cycle is running — watch the status above refresh.' });
      }
      onRefresh();
    } catch (err) {
      toast({ title: 'Could not start sync', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Replication daemon state */}
      <Card>
        <CardContent className="p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge2 tone={daemon.tone}>{daemon.label}</Badge2>
            {status.codeTag && (
              <Badge2 tone="navy">Device <span className="font-mono ml-1">{status.codeTag}</span></Badge2>
            )}
            {status.configured && (
              status.bootstrapped
                ? <Badge2 tone="green">Initial sync complete</Badge2>
                : <Badge2 tone="amber">Initial sync in progress…</Badge2>
            )}
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground uppercase tracking-wide">Head-office server</p>
              <p className="font-medium truncate" title={status.cloudUrl ?? undefined}>{status.cloudUrl ?? 'Not configured'}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground uppercase tracking-wide">Last push</p>
              <p className="whitespace-nowrap">{formatDate(status.lastPushAt)}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground uppercase tracking-wide">Last pull</p>
              <p className="whitespace-nowrap">{formatDate(status.lastPullAt)}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground uppercase tracking-wide">Last sync</p>
              <p className="whitespace-nowrap">{formatDate(status.lastSyncAt)}</p>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            {status.counts.pushCount.toLocaleString('en-GH')} push and {status.counts.pullCount.toLocaleString('en-GH')} pull cycles completed since this till started.
          </p>
        </CardContent>
      </Card>

      {/* Replication queue depths — zeros are the healthy state */}
      <div className="stagger grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard title="Pending upload" value={status.pendingOutbox} icon={<ArrowUpFromLine className="h-5 w-5" />} tone={status.pendingOutbox > 0 ? 'gold' : 'green'} />
        <StatCard title="Pending retries" value={status.pendingDeferred} icon={<RotateCcw className="h-5 w-5" />} tone={status.pendingDeferred > 0 ? 'gold' : 'green'} />
        <StatCard title="Dead-lettered upload" value={status.deadOutbox} icon={<AlertTriangle className="h-5 w-5" />} tone={status.deadOutbox > 0 ? 'rose' : 'slate'} />
        <StatCard title="Dead-lettered retries" value={status.deadDeferred} icon={<CloudOff className="h-5 w-5" />} tone={status.deadDeferred > 0 ? 'rose' : 'slate'} />
      </div>

      {status.lastError && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800 flex gap-2">
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
          <span className="break-words">{status.lastError}</span>
        </div>
      )}

      {canManage && status.configured && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void runCycle(false)} disabled={running}>
            <RefreshCw className={`h-4 w-4 mr-1 ${running ? 'animate-spin' : ''}`} />
            {running ? 'Starting…' : 'Sync now'}
          </Button>
          {dead > 0 && (
            <Button variant="outline" onClick={() => void runCycle(true)} disabled={running}>
              <RotateCcw className="h-4 w-4 mr-1" />Retry dead-lettered ({dead})
            </Button>
          )}
        </div>
      )}

      <Card>
        <CardContent className="p-4 space-y-2 text-sm text-muted-foreground">
          <p className="font-medium text-foreground flex items-center gap-2"><Info className="h-4 w-4" />How this till works</p>
          <p>This till runs on its own local database. Sales, stock and customers sync automatically with the head-office server whenever the internet is available. While offline, the till keeps selling — nothing is queued in the browser; everything is recorded locally and uploaded automatically later.</p>
        </CardContent>
      </Card>
    </div>
  );
}

/** Cloud mode — this installation is the head-office hub: install/repair the
 *  change-capture infrastructure and manage the registered branch devices. */
function CloudReplicationPanel() {
  const { toast } = useToast();
  const [installing, setInstalling] = useState(false);
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [devicesLoading, setDevicesLoading] = useState(true);
  const [addOpen, setAddOpen] = useState(false);
  const [keyInfo, setKeyInfo] = useState<{ device: CreatedDevice; key: string } | null>(null);
  const [revoking, setRevoking] = useState<DeviceRow | null>(null);

  const loadDevices = useCallback(async () => {
    setDevicesLoading(true);
    try {
      const d = await apiGet<{ items: DeviceRow[] }>('/api/sync/devices');
      setDevices(d.items ?? []);
    } catch {
      setDevices([]);
    } finally {
      setDevicesLoading(false);
    }
  }, []);
  useEffect(() => { void loadDevices(); }, [loadDevices]);

  const install = async () => {
    if (installing) return;
    setInstalling(true);
    try {
      const r = await apiPost<{ ok: boolean; role: string; statements: number }>('/api/sync/install');
      toast({ title: 'Sync infrastructure ready', description: `Role: ${r.role} — ${r.statements} idempotent statements applied.` });
    } catch (err) {
      toast({ title: 'Installation failed', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setInstalling(false);
    }
  };

  const toggleActive = async (d: DeviceRow) => {
    try {
      await apiPatch(`/api/sync/devices/${d.id}`, { isActive: !d.isActive });
      toast({ title: d.isActive ? 'Device deactivated' : 'Device activated', description: d.name });
    } catch (err) {
      toast({ title: 'Could not update device', description: errorMessage(err), variant: 'destructive' });
    } finally {
      await loadDevices();
    }
  };

  const revoke = async (d: DeviceRow) => {
    try {
      await apiDelete(`/api/sync/devices/${d.id}`);
      toast({ title: 'Device revoked', description: `${d.name} can no longer reach this server.` });
    } catch (err) {
      toast({ title: 'Could not revoke device', description: errorMessage(err), variant: 'destructive' });
    } finally {
      await loadDevices();
    }
  };

  const columns: Column<DeviceRow>[] = [
    { key: 'name', header: 'Device', render: (d) => (
      <div className="min-w-0">
        <p className="font-medium truncate">{d.name}</p>
        <p className="text-xs text-muted-foreground">Registered {formatDate(d.createdAt, false)}</p>
      </div>
    ) },
    { key: 'codeTag', header: 'Code tag', render: (d) => <span className="font-mono text-sm font-medium">{d.codeTag}</span> },
    { key: 'branch', header: 'Branch', render: (d) => d.branchName ?? <span className="text-muted-foreground">—</span> },
    { key: 'status', header: 'Status', render: (d) => d.isActive ? <Badge2 tone="green">active</Badge2> : <Badge2 tone="rose">inactive</Badge2> },
    { key: 'lastSeen', header: 'Last seen', className: 'hidden sm:table-cell', render: (d) => (
      d.lastSeenAt ? formatDate(d.lastSeenAt) : <span className="text-muted-foreground">Never</span>
    ) },
    { key: 'actions', header: '', className: 'text-right', render: (d) => (
      <div className="flex items-center justify-end gap-1">
        <Button variant="ghost" size="icon" aria-label={d.isActive ? `Deactivate ${d.name}` : `Activate ${d.name}`} onClick={() => void toggleActive(d)}>
          <Power className={`h-4 w-4 ${d.isActive ? 'text-rose-600' : 'text-emerald-600'}`} />
        </Button>
        <Button variant="ghost" size="icon" aria-label={`Revoke ${d.name}`} onClick={() => setRevoking(d)}>
          <Trash2 className="h-4 w-4 text-rose-600" />
        </Button>
      </div>
    ) },
  ];

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="p-4 space-y-3">
          <p className="text-sm font-medium flex items-center gap-2"><CloudCog className="h-4 w-4" />Sync infrastructure</p>
          <p className="text-sm text-muted-foreground">
            Change-capture triggers and the sync tables live in the cloud database. Run this once after deploying a replication release, or to repair them — it is idempotent.
          </p>
          <div>
            <Button onClick={() => void install()} disabled={installing}>
              {installing ? 'Applying…' : 'Initialize / repair sync infrastructure'}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base">Branch devices</CardTitle>
              <CardDescription>Each branch laptop registers as a device. The device key is shown once at creation — copy it into the laptop's environment file.</CardDescription>
            </div>
            <Button onClick={() => setAddOpen(true)} className="self-start"><Plus className="h-4 w-4 mr-1" />Add device</Button>
          </div>
        </CardHeader>
        <CardContent>
          <DataTable
            columns={columns} rows={devices} loading={devicesLoading}
            empty={<EmptyState title="No branch devices registered yet." description="Register a branch laptop so it can replicate sales, stock and customers with this server." />}
          />
        </CardContent>
      </Card>

      <AddDeviceDialog
        open={addOpen} onOpenChange={setAddOpen}
        onCreated={(device, key) => { setKeyInfo({ device, key }); void loadDevices(); }}
      />

      <DeviceKeyDialog info={keyInfo} onClose={() => setKeyInfo(null)} />

      <ConfirmDialog
        open={!!revoking} onOpenChange={(o) => !o && setRevoking(null)}
        title="Revoke device?"
        description={revoking ? `Device "${revoking.name}" will immediately lose access. Its local data stays intact.` : ''}
        confirmLabel="Revoke device" destructive
        onConfirm={() => revoking ? revoke(revoking) : Promise.resolve()}
      />
    </div>
  );
}

function AddDeviceDialog({ open, onOpenChange, onCreated }: {
  open: boolean; onOpenChange: (o: boolean) => void;
  onCreated: (device: CreatedDevice, key: string) => void;
}) {
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [branchId, setBranchId] = useState('');
  const [codeTag, setCodeTag] = useState('');
  const [branches, setBranches] = useState<{ id: string; name: string; code: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const tagOk = /^[A-Z0-9]{2,6}$/.test(codeTag);

  useEffect(() => {
    if (!open) return;
    setName(''); setBranchId(''); setCodeTag('');
    apiGet<{ items: { id: string; name: string; code: string }[] }>('/api/branches')
      .then((d) => setBranches(d.items ?? []))
      .catch(() => setBranches([]));
  }, [open]);

  const submit = async () => {
    if (busy || !tagOk) return;
    setBusy(true);
    try {
      const r = await apiPost<{ device: CreatedDevice; key: string }>('/api/sync/devices', {
        name: name.trim(), codeTag, branchId: branchId || null,
      });
      onOpenChange(false);
      onCreated(r.device, r.key);
    } catch (err) {
      toast({ title: 'Could not create device', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={open} onOpenChange={onOpenChange}
      title="Add branch device"
      description="Registers a branch laptop. The device key is generated once at creation — copy it into the laptop's environment file."
      icon={<KeyRound className="h-5 w-5" />}
      footer={
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy || name.trim().length < 2 || !tagOk}>{busy ? 'Creating…' : 'Create device'}</Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label="Name" required hint="e.g. Tema Branch Till 1">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Tema Branch Till 1" maxLength={60} />
        </Field>
        <Field label="Branch" hint="Optional — ties this device's activity to a branch.">
          <Select value={branchId || 'none'} onValueChange={(v) => setBranchId(v === 'none' ? '' : v)}>
            <SelectTrigger className="bg-background"><SelectValue placeholder="Select a branch" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">No specific branch</SelectItem>
              {branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Code tag" required hint="2–6 letters/digits — appears in receipt numbers, e.g. TMA → RCP-TMA-000123. Must be unique.">
          <Input value={codeTag} onChange={(e) => setCodeTag(e.target.value.toUpperCase())} placeholder="TMA" maxLength={6} className="font-mono" />
        </Field>
      </div>
    </FormDialog>
  );
}

/** One-time device key dialog — the key is returned by the API exactly once,
 *  so it is displayed with a strong warning, a copy button, and a ready-to-
 *  paste .env snippet built from the CURRENT origin. */
function DeviceKeyDialog({ info, onClose }: { info: { device: CreatedDevice; key: string } | null; onClose: () => void }) {
  const { toast } = useToast();
  // Keyed by device id so the copied markers reset naturally when a new key is shown.
  const [copied, setCopied] = useState<{ what: 'key' | 'env'; deviceId: string } | null>(null);

  // Built with the CURRENT origin so the owner can paste it straight into the laptop's .env.
  const envSnippet = info && typeof window !== 'undefined'
    ? [
        'APP_MODE=local',
        `CLOUD_SYNC_URL=${window.location.origin}`,
        `SYNC_DEVICE_ID=${info.device.id}`,
        `SYNC_DEVICE_KEY=${info.key}`,
        `SYNC_CODE_TAG=${info.device.codeTag}`,
      ].join('\n')
    : '';
  const copiedWhat = info && copied?.deviceId === info.device.id ? copied.what : null;

  const copy = async (what: 'key' | 'env', text: string) => {
    if (!info) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied({ what, deviceId: info.device.id });
      toast({ title: 'Copied' });
    } catch {
      toast({ title: 'Could not copy', description: 'Select the text and copy it manually.', variant: 'destructive' });
    }
  };

  return (
    <FormDialog
      open={!!info} onOpenChange={(o) => !o && onClose()}
      title="Device key — copy it now"
      description={info ? `Credentials for ${info.device.name} (${info.device.codeTag}).` : ''}
      icon={<KeyRound className="h-5 w-5" />}
      footer={<Button onClick={onClose}>Done — I saved the key</Button>}
    >
      <div className="space-y-4">
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800 flex gap-2">
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
          <span className="font-medium">This key is shown ONCE. If lost, revoke the device and create a new one.</span>
        </div>
        <div>
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Device key</p>
            <Button variant="outline" size="sm" onClick={() => info && void copy('key', info.key)}>
              {copiedWhat === 'key' ? <CheckCheck className="h-3.5 w-3.5 mr-1" /> : <Copy className="h-3.5 w-3.5 mr-1" />}
              Copy
            </Button>
          </div>
          <code className="block rounded-lg bg-navy-950 text-navy-50 font-mono text-xs p-3 break-all select-text">{info?.key ?? ''}</code>
        </div>
        <div>
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Environment file</p>
            <Button variant="outline" size="sm" onClick={() => void copy('env', envSnippet)}>
              {copiedWhat === 'env' ? <CheckCheck className="h-3.5 w-3.5 mr-1" /> : <Copy className="h-3.5 w-3.5 mr-1" />}
              Copy
            </Button>
          </div>
          <pre className="rounded-lg bg-navy-950 text-navy-50 font-mono text-xs p-3 overflow-auto whitespace-pre select-text" style={{ scrollbarWidth: 'thin' }}>{envSnippet}</pre>
        </div>
      </div>
    </FormDialog>
  );
}

function ResolveConflictDialog({ conflict, onOpenChange, onSaved }: {
  conflict: ConflictRow | null; onOpenChange: (o: boolean) => void; onSaved: () => void;
}) {
  const { toast } = useToast();
  const [resolution, setResolution] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (conflict) setResolution(''); }, [conflict]);

  const submit = async () => {
    if (!conflict || busy) return;
    setBusy(true);
    try {
      await apiPatch(`/api/sync/conflicts/${conflict.id}`, { resolution });
      toast({ title: 'Conflict resolved', description: 'The resolution note has been recorded in the audit log.' });
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toast({ title: 'Could not resolve conflict', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={!!conflict} onOpenChange={onOpenChange}
      title="Resolve sync conflict"
      description={conflict ? `Record how this offline sale was handled: ${conflict.reason}` : ''}
      footer={
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy || resolution.trim().length < 5}>{busy ? 'Resolving…' : 'Mark resolved'}</Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label="Resolution note" required hint="e.g. Stock corrected via adjustment; sale re-keyed as RCP-000123.">
          <Textarea rows={3} value={resolution} onChange={(e) => setResolution(e.target.value)} maxLength={1000} />
        </Field>
        {conflict?.payload ? (
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground mb-1.5">Original payload (preserved verbatim)</p>
            <pre className="max-h-48 overflow-auto rounded-lg bg-navy-950 text-navy-50 text-xs p-3" style={{ scrollbarWidth: 'thin' }}>
              {JSON.stringify(conflict.payload as Record<string, unknown>, null, 2)}
            </pre>
          </div>
        ) : null}
      </div>
    </FormDialog>
  );
}

// ============================ Offline sign-in (Task 65) ============================

/** This device's offline sign-in tickets: who can sign in here when the
 *  internet is down, when each was saved, when it expires — and a Remove
 *  control, because the tickets are device-bound credentials material. */
function OfflineSigninPanel() {
  const { user } = useApp();
  const { toast } = useToast();
  const [tickets, setTickets] = useState<TicketSummary[] | null>(null);
  const [confirming, setConfirming] = useState<TicketSummary | null>(null);

  const reload = useCallback(() => setTickets(listOfflineTickets()), []);
  // Load on mount (localStorage is an external system — read it async like useOptions).
  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => { if (!cancelled) reload(); });
    return () => { cancelled = true; };
  }, [reload]);

  const remove = (t: TicketSummary) => {
    removeOfflineTicket(t.userId);
    toast({ title: 'Offline sign-in removed', description: `${t.displayName} can no longer sign in on this device while it is offline.` });
    setConfirming(null);
    reload();
  };

  const days = Math.round(OFFLINE_TICKET_MAX_AGE_MS / 86400000);

  return (
    <div className="space-y-4">
      {/* How it works — the honest security model */}
      <Card>
        <CardContent className="p-4 space-y-2 text-sm text-muted-foreground">
          <p className="font-medium text-foreground flex items-center gap-2"><KeyRound className="h-4 w-4" />How offline sign-in works</p>
          <p>· When someone signs in while this device is online, a <span className="font-medium text-foreground">password verifier</span> (PBKDF2, 150,000 iterations, random salt — never the password itself) plus a snapshot of their name, role, permissions and branch/shop is saved on <span className="font-medium text-foreground">this device only</span>.</p>
          <p>· If the internet goes down, those staff can still sign in here — the typed password is verified against the saved verifier. The session lasts {12} hours and opens with an <span className="font-medium text-foreground">“offline” marker</span>; cash sales queue exactly as they always have.</p>
          <p>· The moment connectivity returns, this till automatically converts the offline session into a real server session (the sign-in credentials are held only until then, and wiped after) — and queued sales sync.</p>
          <p>· Tickets expire after <span className="font-medium text-foreground">{days} days</span> without an online sign-in. A password reset or deactivation done at the server takes effect on this device once it reconnects — until then an old ticket keeps working offline; remove it here if a device leaves your control.</p>
          <p>· Accounts still on their admin-issued starter password cannot sign in offline — they must connect once and set their own password first.</p>
        </CardContent>
      </Card>

      {tickets === null ? (
        <Loading rows={3} />
      ) : tickets.length === 0 ? (
        <EmptyState
          icon={<CloudOff className="h-8 w-8" />}
          title="No offline sign-ins saved on this device"
          description="Sign in once while this device is online (with the offline checkbox ticked on the sign-in screen) and the credentials needed to keep working through outages are stored here — securely hashed, never as the password itself."
        />
      ) : (
        <div className="border rounded-lg overflow-auto max-h-96" style={{ scrollbarWidth: 'thin' }}>
          <table className="w-full text-sm">
            <thead className="thead-brand sticky top-0">
              <tr>
                <th className="text-left font-medium px-3 py-2.5">Staff member</th>
                <th className="text-left font-medium px-3 py-2.5 hidden sm:table-cell">Sign-in handles</th>
                <th className="text-left font-medium px-3 py-2.5 hidden md:table-cell">Saved</th>
                <th className="text-left font-medium px-3 py-2.5">Valid until</th>
                <th className="text-right font-medium px-3 py-2.5">Actions</th>
              </tr>
            </thead>
            <tbody>
              {tickets.map((t) => (
                <tr key={t.userId} className="border-t">
                  <td className="px-3 py-2.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <UserCircle2 className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                      <div className="min-w-0">
                        <p className="font-medium truncate flex items-center gap-1.5">
                          {t.displayName}
                          {t.userId === user?.id && <Badge2 tone="green">you</Badge2>}
                        </p>
                        <p className="text-xs text-muted-foreground truncate">{t.role ?? '—'}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2.5 hidden sm:table-cell text-muted-foreground">
                    <span className="break-all">{[t.email, t.username ? `@${t.username}` : null].filter(Boolean).join(' · ')}</span>
                  </td>
                  <td className="px-3 py-2.5 hidden md:table-cell text-muted-foreground whitespace-nowrap">{formatDate(new Date(t.issuedAt).toISOString())}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    {t.expired
                      ? <Badge2 tone="rose">expired</Badge2>
                      : <Badge2 tone="green">valid · {formatDate(new Date(t.expiresAt).toISOString())}</Badge2>}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <Button variant="ghost" size="icon" aria-label={`Remove offline sign-in for ${t.displayName}`} onClick={() => setConfirming(t)}>
                      <Trash2 className="h-4 w-4 text-rose-600" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmDialog
        open={!!confirming}
        onOpenChange={(o) => !o && setConfirming(null)}
        title="Remove this offline sign-in?"
        description={confirming ? `${confirming.displayName} will no longer be able to sign in on this device while it is offline. They can sign in here again the next time the device is online.` : ''}
        onConfirm={() => confirming && remove(confirming)}
      />
    </div>
  );
}
