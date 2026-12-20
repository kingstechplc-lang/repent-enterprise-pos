// Repent Enterprise — local sync engine: the branch-side half of replication.
// Boots a fresh install with a full snapshot (bootstrap), then keeps the local
// database converging with the cloud hub: push the outbox, pull foreign
// changes by cursor, retry deferred items. One cycle = one safe convergence
// step; the daemon in daemon.ts runs cycles on an interval.
// Developed and Powered by KINGSTECH PLC.
import { db } from '@/lib/db';
import { applyChanges, type SyncChange, type ApplyOutcome } from './apply';
import { REPLICATED_MODELS } from './registry';

export type SyncConfig = {
  cloudUrl: string;
  deviceId: string;
  deviceKey: string;
  codeTag: string;
  branchId: string | null;
  intervalMs: number;
};

const MAX_PUSH_ATTEMPTS = 8;
const MAX_DEFERRED_ATTEMPTS = 20;
const PUSH_BATCH = 100;
const PULL_LIMIT = 200;
const BOOTSTRAP_PAGE = 200;

export class SyncNetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SyncNetworkError';
  }
}
export class SyncServerError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'SyncServerError';
    this.code = code;
  }
}

/** Local deployment config (APP_MODE=local + hub credentials). */
export function getSyncConfig(): SyncConfig | null {
  if (process.env.APP_MODE !== 'local') return null;
  const cloudUrl = (process.env.CLOUD_SYNC_URL || '').trim().replace(/\/+$/, '');
  const deviceId = (process.env.SYNC_DEVICE_ID || '').trim();
  const deviceKey = (process.env.SYNC_DEVICE_KEY || '').trim();
  if (!cloudUrl || !deviceId || !deviceKey) return null; // standalone local (no hub)
  return {
    cloudUrl,
    deviceId,
    deviceKey,
    codeTag: (process.env.SYNC_CODE_TAG || '').trim().toUpperCase(),
    branchId: (process.env.BRANCH_ID || '').trim() || null,
    intervalMs: Math.max(5_000, Number(process.env.SYNC_INTERVAL_MS) || 20_000),
  };
}

export function isLocalMode(): boolean {
  return process.env.APP_MODE === 'local';
}

// ------------------------------------------------------------------- hub I/O

async function callCloud(path: string, body: unknown): Promise<any> {
  const cfg = getSyncConfig();
  if (!cfg) throw new SyncServerError('NOT_LOCAL', 'Sync is not configured on this installation.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);
  try {
    const res = await fetch(`${cfg.cloudUrl}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-device-id': cfg.deviceId,
        'x-device-key': cfg.deviceKey,
      },
      body: JSON.stringify(body ?? {}),
      signal: controller.signal,
      cache: 'no-store',
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      const code = json?.error?.code ?? `HTTP_${res.status}`;
      throw new SyncServerError(code, json?.error?.message ?? `Hub responded ${res.status}`);
    }
    return json?.data ?? json;
  } catch (e) {
    if (e instanceof SyncServerError) throw e;
    // fetch network/abort/DNS failures — the hub (or internet) is unreachable
    throw new SyncNetworkError(e instanceof Error ? e.message : String(e));
  } finally {
    clearTimeout(timer);
  }
}

// ------------------------------------------------------------------- state

async function getState() {
  return db.syncState.upsert({
    where: { id: 'global' },
    create: { id: 'global' },
    update: {},
  });
}

type SyncStateUpdate = Partial<{
  status: string;
  lastSeq: bigint;
  bootstrapped: boolean;
  lastPushAt: Date;
  lastPullAt: Date;
  lastSyncAt: Date;
  lastError: string | null;
  lastErrorAt: Date;
  pushCount: number | { increment: number };
  pullCount: number | { increment: number };
  pendingDead: number | { increment: number };
}>;

async function setState(update: SyncStateUpdate) {
  await db.syncState.update({ where: { id: 'global' }, data: update });
}

// ------------------------------------------------------------------- cycle

export type CycleSummary = {
  status: 'IDLE' | 'OFFLINE' | 'ERROR';
  pushed: number;
  pulled: number;
  bootstrapped: boolean;
  error?: string;
};

let running: Promise<CycleSummary> | null = null;

/** Runs one convergence cycle (single-flight: concurrent callers await the same run). */
export function runCycle(): Promise<CycleSummary> {
  if (running) return running;
  running = (async (): Promise<CycleSummary> => {
    const started = Date.now();
    let pushed = 0;
    let pulled = 0;
    try {
      await getState();
      const st = await getState();
      await setState({ status: 'SYNCING', lastError: null });
      if (!st.bootstrapped) {
        const bs = await bootstrap();
        pulled += bs;
      }
      pushed = await pushAll();
      pulled += await pullAll();
      await retryDeferred();
      await setState({ status: 'IDLE', lastSyncAt: new Date(), lastError: null });
      console.log(`[sync] cycle done in ${Date.now() - started}ms — pushed ${pushed}, pulled ${pulled}`);
      return { status: 'IDLE', pushed, pulled, bootstrapped: true };
    } catch (e) {
      if (e instanceof SyncNetworkError) {
        await setState({ status: 'OFFLINE', lastSyncAt: new Date() }).catch(() => {});
        return { status: 'OFFLINE', pushed, pulled, bootstrapped: false, error: e.message };
      }
      const msg = e instanceof Error ? e.message : String(e);
      console.error('[sync] cycle failed:', e);
      await setState({ status: 'ERROR', lastError: msg, lastErrorAt: new Date() }).catch(() => {});
      return { status: 'ERROR', pushed, pulled, bootstrapped: false, error: msg };
    } finally {
      running = null;
    }
  })();
  return running;
}

// ------------------------------------------------------------------- bootstrap

async function bootstrap(): Promise<number> {
  const hs = await callCloud('/api/sync/pull', { handshake: true });
  const startSeq = BigInt(hs.maxSeq ?? 0);
  const models: string[] = (hs.models ?? []).filter((m: string) => REPLICATED_MODELS.includes(m));
  let appliedTotal = 0;

  for (const model of models) {
    let afterId = '';
    for (;;) {
      const page = await callCloud('/api/sync/pull', { bootstrap: { model, afterId } });
      const changes: SyncChange[] = (page.changes ?? []).map((c: any) => ({
        model: c.model,
        recordId: c.recordId,
        op: c.op,
        payload: c.payload,
      }));
      if (changes.length) {
        const r = await applyChanges(changes, { role: 'local' });
        appliedTotal += r.applied;
        await deferFailures(r.errors, 'PULL', BigInt(0));
        afterId = page.lastId ?? afterId;
      }
      if (!page.hasMore) break;
    }
  }

  await setState({ lastSeq: startSeq, bootstrapped: true });
  console.log(`[sync] bootstrap complete — ${appliedTotal} rows, cursor at seq ${startSeq}`);
  return appliedTotal;
}

// ------------------------------------------------------------------- push

async function pushAll(): Promise<number> {
  let pushed = 0;
  for (;;) {
    const rows = await db.syncOutbox.findMany({
      where: { attempts: { lt: MAX_PUSH_ATTEMPTS } },
      orderBy: { id: 'asc' },
      take: PUSH_BATCH,
    });
    if (!rows.length) break;

    // Collapse to the last op per record — intermediate updates are redundant.
    const groups = new Map<string, typeof rows>();
    for (const r of rows) {
      const key = `${r.model}\u0000${r.recordId}`;
      const g = groups.get(key);
      if (g) g.push(r);
      else groups.set(key, [r]);
    }
    const changes: SyncChange[] = [...groups.values()].map((g) => {
      const last = g[g.length - 1];
      return { ref: last.id.toString(), model: last.model, recordId: last.recordId, op: last.op as 'UPSERT' | 'DELETE', payload: last.payload };
    });

    const res = await callCloud('/api/sync/push', { changes });
    const results: ApplyOutcome[] = res.results ?? [];
    const byRef = new Map(results.map((r) => [r.ref ?? '', r]));

    const doneIds: bigint[] = [];
    const retryIds: { id: bigint; error: string }[] = [];
    for (const g of groups.values()) {
      const ref = g[g.length - 1].id.toString();
      const outcome = byRef.get(ref);
      if (!outcome || outcome.status === 'APPLIED' || outcome.status === 'SKIPPED') {
        for (const r of g) doneIds.push(r.id);
      } else {
        for (const r of g) retryIds.push({ id: r.id, error: outcome.error ?? 'Hub rejected the change' });
      }
    }

    if (doneIds.length) {
      await db.syncOutbox.deleteMany({ where: { id: { in: doneIds } } });
      pushed += doneIds.length;
    }
    for (const { id, error } of retryIds) {
      const row = rows.find((r) => r.id === id);
      const attempts = (row?.attempts ?? 0) + 1;
      if (attempts >= MAX_PUSH_ATTEMPTS) {
        // Dead-letter: keep the row (attempts >= MAX) for inspection + manual retry.
        await db.syncOutbox.update({ where: { id }, data: { attempts, lastError: error } });
        await db.syncState.update({ where: { id: 'global' }, data: { pendingDead: { increment: 1 } } });
      } else {
        await db.syncOutbox.update({ where: { id }, data: { attempts, lastError: error } });
      }
    }

    // If every row in the batch failed with attempts hitting the cap, break to
    // avoid a hot loop over permanently-poisoned rows.
    if (!doneIds.length && retryIds.length) break;
  }
  if (pushed) await setState({ lastPushAt: new Date(), pushCount: { increment: 1 } });
  return pushed;
}

// ------------------------------------------------------------------- pull

async function pullAll(): Promise<number> {
  let pulled = 0;
  for (;;) {
    const st = await getState();
    const res = await callCloud('/api/sync/pull', { cursor: st.lastSeq.toString(), limit: PULL_LIMIT });
    const changes: SyncChange[] = (res.changes ?? []).map((c: any) => ({
      ref: c.seq != null ? String(c.seq) : undefined,
      model: c.model,
      recordId: c.recordId,
      op: c.op,
      payload: c.payload,
    }));
    if (!changes.length) {
      // Nothing foreign pending; safe to advance past our own echoed entries.
      if (res.maxSeq != null) {
        const maxSeq = BigInt(res.maxSeq);
        if (maxSeq > st.lastSeq) await setState({ lastSeq: maxSeq, lastPullAt: new Date() });
      }
      break;
    }
    const r = await applyChanges(changes, { role: 'local' });
    pulled += r.applied;
    await deferFailures(r.errors, 'PULL', BigInt(res.maxSeq ?? 0));
    await setState({
      lastSeq: BigInt(res.maxSeq ?? 0),
      lastPullAt: new Date(),
      pullCount: { increment: 1 },
    });
    if (!res.hasMore) break;
  }
  return pulled;
}

// ------------------------------------------------------------------- deferred

async function deferFailures(errors: ApplyOutcome[], source: 'PULL' | 'PUSH', seq: bigint) {
  if (!errors.length) return;
  await db.syncDeferred.createMany({
    data: errors.map((e) => ({
      model: e.model,
      recordId: e.recordId,
      op: e.op ?? 'UPSERT',
      payload: e.payload ?? '',
      seq,
      source,
      lastError: e.error ?? 'unknown error',
    })),
  }).catch(() => {});
}

/** Retries deferred changes (FK-ordering survivors and transient failures). */
async function retryDeferred(): Promise<number> {
  const rows = await db.syncDeferred.findMany({
    where: { attempts: { lt: MAX_DEFERRED_ATTEMPTS } },
    orderBy: { id: 'asc' },
    take: 300,
  });
  if (!rows.length) return 0;
  const changes: SyncChange[] = rows.map((r) => ({
    ref: r.id.toString(),
    model: r.model,
    recordId: r.recordId,
    op: r.op as 'UPSERT' | 'DELETE',
    payload: r.payload,
  }));
  const r = await applyChanges(changes, { role: 'local' });
  const byRef = new Map(r.outcomes.map((o) => [o.ref ?? '', o]));
  let fixed = 0;
  for (const row of rows) {
    const outcome = byRef.get(row.id.toString());
    if (!outcome || outcome.status === 'APPLIED') {
      await db.syncDeferred.delete({ where: { id: row.id } }).catch(() => {});
      fixed++;
    } else if (outcome.status === 'ERROR') {
      const attempts = row.attempts + 1;
      await db.syncDeferred
        .update({ where: { id: row.id }, data: { attempts, lastError: outcome.error } })
        .catch(() => {});
    }
  }
  return fixed;
}

/** Resets dead-lettered outbox + deferred rows for a manual retry (Sync module). */
export async function resetDeadLetters(): Promise<{ outbox: number; deferred: number }> {
  const o = await db.syncOutbox.updateMany({ where: { attempts: { gte: MAX_PUSH_ATTEMPTS } }, data: { attempts: 0, lastError: null } });
  const d = await db.syncDeferred.updateMany({ where: { attempts: { gte: MAX_DEFERRED_ATTEMPTS } }, data: { attempts: 0, lastError: null } });
  await db.syncState.update({ where: { id: 'global' }, data: { pendingDead: 0 } }).catch(() => {});
  return { outbox: o.count, deferred: d.count };
}

// ------------------------------------------------------------------- status

export type SyncStatus = {
  mode: 'local' | 'cloud';
  configured: boolean;
  deviceId: string | null;
  codeTag: string | null;
  branchId: string | null;
  cloudUrl: string | null;
  status: string;
  bootstrapped: boolean;
  lastSeq: string;
  lastPushAt: string | null;
  lastPullAt: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
  pendingOutbox: number;
  deadOutbox: number;
  pendingDeferred: number;
  deadDeferred: number;
  counts: { pushCount: number; pullCount: number };
};

export async function getSyncStatus(): Promise<SyncStatus> {
  if (!isLocalMode()) {
    return {
      mode: 'cloud', configured: false, deviceId: null, codeTag: null, branchId: null, cloudUrl: null,
      status: 'CLOUD', bootstrapped: true, lastSeq: '0', lastPushAt: null, lastPullAt: null, lastSyncAt: null,
      lastError: null, pendingOutbox: 0, deadOutbox: 0, pendingDeferred: 0, deadDeferred: 0, counts: { pushCount: 0, pullCount: 0 },
    };
  }
  const cfg = getSyncConfig();
  const state = await getState();
  const [pendingOutbox, deadOutbox, pendingDeferred, deadDeferred] = await Promise.all([
    db.syncOutbox.count({ where: { attempts: { lt: MAX_PUSH_ATTEMPTS } } }),
    db.syncOutbox.count({ where: { attempts: { gte: MAX_PUSH_ATTEMPTS } } }),
    db.syncDeferred.count({ where: { attempts: { lt: MAX_DEFERRED_ATTEMPTS } } }),
    db.syncDeferred.count({ where: { attempts: { gte: MAX_DEFERRED_ATTEMPTS } } }),
  ]);
  const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
  return {
    mode: 'local',
    configured: !!cfg,
    deviceId: cfg?.deviceId ?? null,
    codeTag: cfg?.codeTag ?? null,
    branchId: cfg?.branchId ?? null,
    cloudUrl: cfg?.cloudUrl ?? null,
    status: cfg ? state.status : 'STANDALONE',
    bootstrapped: state.bootstrapped,
    lastSeq: state.lastSeq.toString(),
    lastPushAt: iso(state.lastPushAt),
    lastPullAt: iso(state.lastPullAt),
    lastSyncAt: iso(state.lastSyncAt),
    lastError: state.lastError,
    pendingOutbox,
    deadOutbox,
    pendingDeferred,
    deadDeferred,
    counts: { pushCount: state.pushCount, pullCount: state.pullCount },
  };
}
