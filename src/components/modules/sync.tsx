'use client';
// Repent Enterprise — offline & sync: device queue status (IndexedDB), manual
// sync, per-item retry/acknowledge, and the server-side conflict register with
// resolution notes. Explains the offline policy in plain language.
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useState } from 'react';
import { apiGet, apiPatch, errorMessage, qs } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import { PageHeader, Loading, EmptyState, formatDate, Badge2, PaginationBar, StatCard } from '../app/shared';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent } from '@/components/ui/card';
import { FormDialog, Field, ConfirmDialog } from '../app/shared';
import { useToast } from '@/hooks/use-toast';
import { getQueue, onQueueChange, syncQueue, updateQueued, acknowledgeQueued, type QueuedSale } from '../app/offline';
import { CloudOff, RefreshCw, RotateCcw, CheckCheck, AlertTriangle, Info } from 'lucide-react';

type ConflictRow = {
  id: string; clientRef: string; reason: string; payload: unknown;
  status: string; createdAt: string; resolvedAt: string | null; resolution: string | null;
  userName: string | null; branchName: string | null; resolvedByName: string | null;
};

const STATE_TONES: Record<string, 'slate' | 'green' | 'amber' | 'rose' | 'sky'> = {
  LOCAL_DRAFT: 'slate', PENDING_SYNC: 'amber', SYNCING: 'sky', SYNCHRONIZED: 'green', CONFLICT: 'rose', REJECTED: 'rose',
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

  const [conflicts, setConflicts] = useState<ConflictRow[]>([]);
  const [conflictTotal, setConflictTotal] = useState(0);
  const [pendingCount, setPendingCount] = useState(0);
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
      const d = await apiGet<{ items: ConflictRow[]; total: number; pendingCount: number }>(`/api/sync/conflicts${qs({ page: p, pageSize: conflictPageSize })}`);
      setConflicts(d.items ?? []);
      setConflictTotal(d.total ?? 0);
      setPendingCount(d.pendingCount ?? 0);
    } catch {
      setConflicts([]);
    } finally {
      setConflictsLoading(false);
    }
  }, [conflictPageSize]);
  useEffect(() => { void loadConflicts(conflictPage); }, [loadConflicts, conflictPage]);

  const summary = queueSummary(queue);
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
        description="Offline cash sales are queued on this device and synced safely; conflicts are flagged for review."
        actions={
          <Button onClick={() => void syncNow()} disabled={syncing || !online}>
            <RefreshCw className={`h-4 w-4 mr-1 ${syncing ? 'animate-spin' : ''}`} />{syncing ? 'Syncing…' : 'Sync now'}
          </Button>
        }
      />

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

      {/* Device queue table */}
      <h2 className="text-sm font-semibold mb-2">Offline queue (this device)</h2>
      {queue.length === 0 ? (
        <EmptyState title="No offline sales queued" description="Sales made while online are recorded directly on the server." />
      ) : (
        <div className="border rounded-lg overflow-auto mb-6 max-h-96" style={{ scrollbarWidth: 'thin' }}>
          <table className="w-full text-sm">
            <thead className="thead-brand sticky top-0">
              <tr>
                <th className="text-left font-medium px-3 py-2.5">Sale ref</th>
                <th className="text-left font-medium px-3 py-2.5">Created</th>
                <th className="text-left font-medium px-3 py-2.5 hidden sm:table-cell">State</th>
                <th className="text-left font-medium px-3 py-2.5">Attempts</th>
                <th className="text-left font-medium px-3 py-2.5 hidden md:table-cell">Last error</th>
                <th className="text-right font-medium px-3 py-2.5">Actions</th>
              </tr>
            </thead>
            <tbody>
              {queue.map((q) => (
                <tr key={q.id} className="border-t">
                  <td className="px-3 py-2.5 font-mono text-xs">{q.payload?.clientRef?.slice(0, 13) ?? q.id.slice(0, 13)}…</td>
                  <td className="px-3 py-2.5 text-muted-foreground whitespace-nowrap">{formatDate(q.createdAt)}</td>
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

      {/* Server conflicts */}
      <h2 className="text-sm font-semibold mb-2">Sync conflicts (server)</h2>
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

      <ResolveConflictDialog conflict={resolving} onOpenChange={(o) => !o && setResolving(null)} onSaved={() => void loadConflicts(conflictPage)} />
    </div>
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
