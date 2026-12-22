'use client';
// Repent Enterprise — offline engine: IndexedDB transaction queue, idempotent sync
// with exponential backoff + jitter, connectivity tracking.
// Developed and Powered by KINGSTECH PLC.
//
// OFFLINE POLICY (documented):
// - Only cash sales may be created offline (card/momo/bank require online verification).
// - Each offline sale gets a client-generated UUID (clientRef) — the server
//   deduplicates on it, so retries never create duplicate sales.
// - Local stock snapshots are NOT proof of global availability; oversold offline
//   sales are recorded as SyncConflicts for manager review.
// - Pending transactions survive reloads; nothing is silently discarded.

const DB_NAME = 're-pos-offline';
const DB_VERSION = 1;
const QUEUE_STORE = 'queue';
const META_STORE = 'meta';

export type QueueState = 'LOCAL_DRAFT' | 'PENDING_SYNC' | 'SYNCING' | 'SYNCHRONIZED' | 'CONFLICT' | 'REJECTED';

export interface QueuedSale {
  id: string; // client UUID
  createdAt: string;
  state: QueueState;
  attempts: number;
  nextAttemptAt?: number;
  lastError?: string;
  payload: any; // checkout payload
  serverResult?: any;
  // Task 67 — the receipt as it was rendered AT THE TILL when this sale was
  // completed offline (same shape as the POS ReceiptData). Lets Sales History
  // and the Offline & Sync screen show/print the true receipt — with the true
  // sale time — while the sale is still queued and after it syncs.
  localReceipt?: any;
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(QUEUE_STORE)) db.createObjectStore(QUEUE_STORE, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDB();
  return new Promise<T>((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    req.onsuccess = () => resolve(req.result as T);
    req.onerror = () => reject(req.error);
    t.oncomplete = () => db.close();
  });
}

export function newClientRef(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

export async function enqueueSale(payload: any, localReceipt?: any): Promise<QueuedSale> {
  const item: QueuedSale = {
    id: payload.clientRef ?? newClientRef(),
    createdAt: new Date().toISOString(),
    state: 'PENDING_SYNC',
    attempts: 0,
    payload,
    ...(localReceipt ? { localReceipt } : {}),
  };
  await tx(QUEUE_STORE, 'readwrite', (s) => s.put(item));
  window.dispatchEvent(new CustomEvent('re-offline-queue-changed'));
  return item;
}

export async function getQueue(): Promise<QueuedSale[]> {
  const items = await tx<QueuedSale[]>(QUEUE_STORE, 'readonly', (s) => s.getAll());
  return (items ?? []).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function updateQueued(item: QueuedSale): Promise<void> {
  await tx(QUEUE_STORE, 'readwrite', (s) => s.put(item));
  window.dispatchEvent(new CustomEvent('re-offline-queue-changed'));
}

export async function removeQueued(id: string): Promise<void> {
  await tx(QUEUE_STORE, 'readwrite', (s) => s.delete(id));
  window.dispatchEvent(new CustomEvent('re-offline-queue-changed'));
}

export async function clearSyncedAndLocalData(): Promise<void> {
  // Called on logout: removes user-specific offline data from this device.
  const items = await getQueue();
  for (const it of items) {
    if (it.state === 'SYNCHRONIZED' || it.state === 'REJECTED') await removeQueued(it.id);
  }
  // Task 65 — the POS catalog snapshot is user/org-scoped; it never outlives sign-out.
  await clearPosBootCache();
  // Task 67 — list snapshots and cached sale receipts are scoped to the signed-in
  // user's data (the server filtered them); they never outlive sign-out either.
  await clearSnapshotCaches();
  window.dispatchEvent(new CustomEvent('re-offline-queue-changed'));
}

// ------------------ POS catalog snapshot (Task 65 offline POS) ------------------
// The POS bootstrap (catalog, categories, payment methods, registers, loyalty,
// promotions, org identity) is cached per branch+shop on every successful
// load. When the till is offline, the POS serves the snapshot with an honest
// "offline catalog" notice — cash sales queue exactly as they already do.
// Stale activeRegisterSession ids are stripped from the snapshot: register
// sessions are server state and must never be trusted offline.

const POS_BOOT_PREFIX = 'pos-boot:';

function posBootKey(branchId: string, storefrontId: string): string {
  return `${POS_BOOT_PREFIX}${branchId}:${storefrontId || 'all'}`;
}

export async function cachePosBoot(branchId: string, storefrontId: string, data: any): Promise<void> {
  const snapshot = { ...data, cachedAt: new Date().toISOString(), activeRegisterSession: null };
  await tx(META_STORE, 'readwrite', (s) => s.put(snapshot, posBootKey(branchId, storefrontId)));
}

export async function loadPosBoot<T = any>(branchId: string, storefrontId: string): Promise<(T & { cachedAt?: string }) | null> {
  try {
    const snap = await tx<any>(META_STORE, 'readonly', (s) => s.get(posBootKey(branchId, storefrontId)));
    return snap ?? null;
  } catch {
    return null;
  }
}

export async function clearPosBootCache(): Promise<void> {
  try {
    const db = await openDB();
    const t = db.transaction(META_STORE, 'readwrite');
    const store = t.objectStore(META_STORE);
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const req = store.getAllKeys();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    for (const k of keys) {
      if (typeof k === 'string' && k.startsWith(POS_BOOT_PREFIX)) store.delete(k);
    }
    await new Promise<void>((resolve) => { t.oncomplete = () => { db.close(); resolve(); }; });
  } catch {
    /* no snapshot yet */
  }
}

function backoffMs(attempts: number): number {
  const base = Math.min(60000, 2000 * Math.pow(2, attempts)); // 2s, 4s, 8s… cap 60s
  return base + Math.random() * 1000; // jitter
}

// ------------------ Task 67 — offline snapshots for read paths ------------------
// The offline queue covers WRITES. Reads (lists, sale receipts) need their own
// answer for a till that lost the server: every successful fetch is snapshotted
// into the same IndexedDB, and when a request can't reach the server the last
// snapshot is served with its age — an honest "cached" view instead of an
// empty screen. All keys carry a user-independent prefix and are wiped on
// logout (the server scoped the data, so it must never cross accounts).

const LIST_SNAPSHOT_PREFIX = 'list:';
const SALE_DETAIL_PREFIX = 'sale-detail:';
const SALE_DETAIL_INDEX_KEY = 'sale-detail-index';
const SALE_DETAIL_CACHE_MAX = 60; // most recent receipts stay printable offline

export async function cacheListSnapshot(key: string, data: unknown): Promise<void> {
  try {
    await tx(META_STORE, 'readwrite', (s) => s.put({ data, cachedAt: new Date().toISOString() }, `${LIST_SNAPSHOT_PREFIX}${key}`));
  } catch {
    /* snapshot best-effort — a failed cache write must never break a load */
  }
}

export async function loadListSnapshot<T = any>(key: string): Promise<{ data: T; cachedAt: string } | null> {
  try {
    const snap = await tx<any>(META_STORE, 'readonly', (s) => s.get(`${LIST_SNAPSHOT_PREFIX}${key}`));
    return snap ?? null;
  } catch {
    return null;
  }
}

/** Task 68 — every snapshot cached for one API path (e.g. ALL /api/sales
 *  queries this device ever fetched, each with its own filters/page). Search
 *  and filters stop being server questions offline: the Sales register merges
 *  these snapshots client-side (deduped by row id, freshest snapshot wins) so
 *  exploring the register keeps working through an outage. Key match is exact
 *  on the path plus its '?' — '/api/sales' never matches '/api/sales/xyz'. */
export async function loadListSnapshotsByPath(path: string): Promise<Array<{ key: string; data: unknown; cachedAt: string }>> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (out: Array<{ key: string; data: unknown; cachedAt: string }>) => {
      if (!settled) { settled = true; resolve(out); }
    };
    openDB().then((db) => {
      const t = db.transaction(META_STORE, 'readonly');
      const store = t.objectStore(META_STORE);
      const prefix = `${LIST_SNAPSHOT_PREFIX}${path}`;
      // Both requests are issued synchronously inside the transaction (an
      // await between them would let IndexedDB auto-commit and invalidate
      // the second request); results are read in oncomplete, where every
      // request's result is still accessible.
      const keysReq = store.getAllKeys();
      const valsReq = store.getAll();
      t.oncomplete = () => {
        const keys = (keysReq.result ?? []) as IDBValidKey[];
        const vals = (valsReq.result ?? []) as unknown[];
        const out: Array<{ key: string; data: unknown; cachedAt: string }> = [];
        keys.forEach((k, i) => {
          if (typeof k !== 'string' || !k.startsWith(prefix)) return;
          if (k.length !== prefix.length && k[prefix.length] !== '?') return;
          const v = vals[i] as { data?: unknown; cachedAt?: string } | undefined;
          if (v && typeof v === 'object' && typeof v.cachedAt === 'string') {
            out.push({ key: k, data: v.data, cachedAt: v.cachedAt });
          }
        });
        db.close();
        finish(out);
      };
      t.onerror = () => { db.close(); finish([]); };
      t.onabort = () => { db.close(); finish([]); };
    }).catch(() => finish([]));
  });
}

/** Snapshots of sale receipts recently opened online — offline reprint material. */
export async function cacheSaleDetail(saleId: string, detail: unknown): Promise<void> {
  try {
    const db = await openDB();
    const t = db.transaction(META_STORE, 'readwrite');
    const store = t.objectStore(META_STORE);
    store.put({ data: detail, cachedAt: new Date().toISOString() }, `${SALE_DETAIL_PREFIX}${saleId}`);
    const idxReq = store.get(SALE_DETAIL_INDEX_KEY);
    idxReq.onsuccess = () => {
      const idx: string[] = Array.isArray(idxReq.result) ? idxReq.result : [];
      const next = [saleId, ...idx.filter((id) => id !== saleId)];
      while (next.length > SALE_DETAIL_CACHE_MAX) {
        const evict = next.pop()!;
        store.delete(`${SALE_DETAIL_PREFIX}${evict}`);
      }
      store.put(next, SALE_DETAIL_INDEX_KEY);
    };
    await new Promise<void>((resolve, reject) => {
      t.oncomplete = () => { db.close(); resolve(); };
      t.onerror = () => { db.close(); reject(t.error); };
    });
  } catch {
    /* best-effort */
  }
}

/** Task 69 — a checkout receipt (the raw Prisma sale the POS checkout API
 *  returns) adapted into the Sales History detail shape, ready for the
 *  sale-detail cache: a receipt completed at THIS till — or an offline sale
 *  the moment it syncs — becomes offline-reprint material immediately, with
 *  its true server numbers and official RCP- code. At completion the sale is
 *  COMPLETED with nothing returned, so returnable qty = qty and returns are
 *  empty — accurate for the moment it is cached, and the offline view always
 *  carries its honest "last seen" banner when it serves this snapshot. */
export function receiptToCachedDetail(sale: any): any {
  if (!sale || typeof sale !== 'object') return null;
  return {
    id: sale.id,
    code: sale.code,
    createdAt: sale.createdAt,
    channel: sale.channel ?? 'RETAIL',
    status: sale.status ?? 'COMPLETED',
    source: sale.source ?? 'ONLINE',
    note: sale.note ?? null,
    subtotal: sale.subtotal ?? 0,
    discountTotal: sale.discountTotal ?? 0,
    taxTotal: sale.taxTotal ?? 0,
    total: sale.total ?? 0,
    paidTotal: sale.paidTotal ?? 0,
    changeDue: sale.changeDue ?? 0,
    loyaltyPointsEarned: sale.loyaltyPointsEarned ?? sale.pointsEarned ?? 0,
    loyaltyPointsRedeemed: sale.loyaltyPointsRedeemed ?? 0,
    branch: {
      id: sale.branch?.id ?? '',
      name: sale.branch?.name ?? '',
      code: sale.branch?.code ?? '',
      address: sale.branch?.address ?? null,
      phone: sale.branch?.phone ?? null,
    },
    storefrontName: sale.storefront?.name ?? null,
    cashier: { id: '', name: sale.user?.name ?? '' },
    customer: sale.customer
      ? { id: sale.customer.id ?? '', code: sale.customer.code ?? '', name: sale.customer.name, phone: sale.customer.phone ?? null, email: sale.customer.email ?? null }
      : null,
    registerSession: null, // not part of the checkout response — honestly absent
    lines: (sale.lines ?? []).map((l: any) => ({
      id: l.id, productId: l.productId, productName: l.productName, sku: l.sku,
      qty: l.qty, unitPrice: l.unitPrice, discount: l.discount, lineTotal: l.lineTotal,
      qtyReturned: l.qtyReturned ?? 0,
      returnableQty: Math.max(0, l.qty - (l.qtyReturned ?? 0)),
      batchTracked: l.batchId != null,
    })),
    payments: (sale.payments ?? []).map((p: any) => ({
      id: p.id, method: p.method, amount: p.amount,
      tendered: p.tendered ?? null, reference: p.reference ?? null, status: p.status,
    })),
    invoice: sale.invoice ?? null,
    returns: [],
    returnedTotal: 0,
    netTotal: sale.total ?? 0,
  };
}

/** Task 69 — cache a just-completed (or just-synced) checkout receipt for
 *  offline reprint. Best-effort: a failed cache write never breaks a sale. */
export async function cacheCheckoutReceipt(sale: any): Promise<void> {
  const detail = receiptToCachedDetail(sale);
  if (!detail?.id) return;
  await cacheSaleDetail(detail.id, detail);
}

export async function loadSaleDetail<T = any>(saleId: string): Promise<{ data: T; cachedAt: string } | null> {
  try {
    const snap = await tx<any>(META_STORE, 'readonly', (s) => s.get(`${SALE_DETAIL_PREFIX}${saleId}`));
    return snap ?? null;
  } catch {
    return null;
  }
}

/** Task 69 — the ids of every sale receipt cached on this device (the index
 *  cacheSaleDetail maintains). Lets the proactive prefetch below skip
 *  receipts that are already offline-printable. */
export async function getCachedSaleDetailIds(): Promise<Set<string>> {
  try {
    const idx = await tx<string[] | undefined>(META_STORE, 'readonly', (s) => s.get(SALE_DETAIL_INDEX_KEY));
    return new Set(Array.isArray(idx) ? idx : []);
  } catch {
    return new Set();
  }
}

/** Task 69 — proactive offline receipts: quietly fetch and cache the details
 *  of the given sale ids — ONLY the ones not already cached. Called after an
 *  ONLINE sales-register load for the newest page, so the receipts a till is
 *  most likely to reprint survive an outage without being opened one by one.
 *  Bounded concurrency, best-effort, always silent. */
export async function prefetchSaleDetails(ids: string[], concurrency = 3): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  const unique = [...new Set(ids.filter((id) => typeof id === 'string' && id.length > 0))];
  if (unique.length === 0) return;
  let cachedIds = new Set<string>();
  try { cachedIds = await getCachedSaleDetailIds(); } catch { /* treat as nothing cached */ }
  const todo = unique.filter((id) => !cachedIds.has(id));
  if (todo.length === 0) return;
  let i = 0;
  const worker = async () => {
    while (i < todo.length) {
      const id = todo[i++];
      try {
        const res = await fetch(`/api/sales/${encodeURIComponent(id)}`, { credentials: 'same-origin' });
        if (!res.ok) continue;
        const body = await res.json().catch(() => null);
        if (body?.ok && body?.data) await cacheSaleDetail(id, body.data);
      } catch {
        /* offline mid-prefetch — harmless; the next online pass retries */
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, worker));
}

/** Wipes every Task 67 read snapshot (logout). */
export async function clearSnapshotCaches(): Promise<void> {
  try {
    const db = await openDB();
    const t = db.transaction(META_STORE, 'readwrite');
    const store = t.objectStore(META_STORE);
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const req = store.getAllKeys();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    for (const k of keys) {
      if (typeof k === 'string' && (k.startsWith(LIST_SNAPSHOT_PREFIX) || k.startsWith(SALE_DETAIL_PREFIX) || k === SALE_DETAIL_INDEX_KEY)) {
        store.delete(k);
      }
    }
    await new Promise<void>((resolve) => { t.oncomplete = () => { db.close(); resolve(); }; });
  } catch {
    /* nothing cached yet */
  }
}

let syncing = false;
let listeners: Array<(queue: QueuedSale[]) => void> = [];

export function onQueueChange(cb: (queue: QueuedSale[]) => void): () => void {
  listeners.push(cb);
  return () => { listeners = listeners.filter((l) => l !== cb); };
}

function notify() {
  getQueue().then((q) => listeners.forEach((l) => l(q)));
}

export async function syncQueue(force = false): Promise<{ synced: number; conflicts: number; failed: number; remaining: number }> {
  if (syncing && !force) return { synced: 0, conflicts: 0, failed: 0, remaining: 0 };
  if (typeof navigator !== 'undefined' && !navigator.onLine) return { synced: 0, conflicts: 0, failed: 0, remaining: 0 };
  syncing = true;
  let synced = 0, conflicts = 0, failed = 0;
  try {
    const queue = await getQueue();
    const now = Date.now();
    for (const item of queue) {
      if (item.state !== 'PENDING_SYNC' && item.state !== 'CONFLICT') continue;
      if (item.state === 'CONFLICT') continue; // conflicts need manual resolution
      if (item.nextAttemptAt && item.nextAttemptAt > now) continue;
      await updateQueued({ ...item, state: 'SYNCING' });
      try {
        // Task 67 — the server must record the moment this sale was MADE, not
        // the moment the queue drained. New payloads carry soldAt already;
        // sales queued before that field existed fall back to item.createdAt
        // (the enqueue time IS the sale time), and the server still guards
        // against nonsense timestamps.
        const syncBody = {
          ...item.payload,
          soldAt: item.payload?.soldAt ?? item.createdAt,
        };
        const res = await fetch('/api/pos/checkout?offline=1', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify(syncBody),
        });
        const body = await res.json().catch(() => null);
        if (res.ok && body?.ok) {
          await updateQueued({ ...item, state: 'SYNCHRONIZED', serverResult: body.data?.sale ?? null, attempts: item.attempts + 1 });
          synced++;
          // Task 69 — the moment an offline sale reaches the server, its
          // OFFICIAL receipt (server id, RCP- code, true numbers) is cached on
          // this device for offline reprint — the cashier never has to open it
          // online first to keep it printable through the next outage.
          if (body.data?.sale) cacheCheckoutReceipt(body.data.sale).catch(() => {});
        } else {
          const code = body?.error?.code ?? 'NETWORK';
          const msg = body?.error?.message ?? 'Sync failed';
          // Hard rejections (validation, permissions, price mismatch) require correction
          const hard = ['VALIDATION_ERROR', 'FORBIDDEN', 'UNAUTHENTICATED', 'METHOD_INVALID', 'PAYMENT_MISMATCH', 'PRODUCT_INVALID', 'BRANCH_FORBIDDEN', 'ACCOUNT_DISABLED'];
          if (hard.includes(code)) {
            await updateQueued({ ...item, state: 'REJECTED', lastError: msg, attempts: item.attempts + 1 });
            failed++;
          } else {
            await updateQueued({ ...item, state: 'PENDING_SYNC', lastError: msg, attempts: item.attempts + 1, nextAttemptAt: Date.now() + backoffMs(item.attempts + 1) });
            failed++;
          }
        }
      } catch (err: any) {
        await updateQueued({ ...item, state: 'PENDING_SYNC', lastError: err?.message ?? 'Network error', attempts: item.attempts + 1, nextAttemptAt: Date.now() + backoffMs(item.attempts + 1) });
        failed++;
      }
    }
  } finally {
    syncing = false;
    notify();
  }
  const remaining = (await getQueue()).filter((q) => q.state === 'PENDING_SYNC' || q.state === 'CONFLICT' || q.state === 'REJECTED').length;
  return { synced, conflicts, failed, remaining };
}

/** Marks a rejected/conflicted item as resolved-after-review (keeps record locally until cleared). */
export async function acknowledgeQueued(id: string): Promise<void> {
  const queue = await getQueue();
  const item = queue.find((q) => q.id === id);
  if (item) await updateQueued({ ...item, state: 'SYNCHRONIZED', lastError: undefined });
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { syncQueue().catch(() => {}); });
  window.addEventListener('re-offline-queue-changed', () => notify());
  setInterval(() => { syncQueue().catch(() => {}); }, 30000); // periodic retry
}
