// Repent Enterprise — hub push endpoint. Branch devices POST batches of
// captured changes; each is applied with last-write-wins semantics and
// re-logged so other devices can pull it. Per-change results are returned so
// the device can dead-letter poison rows without stalling the pipeline.
// Developed and Powered by KINGSTECH PLC.
import { NextRequest } from 'next/server';
import { ok, fail } from '@/lib/api';
import { applyChanges, type SyncChange } from '@/lib/sync/apply';
import { authSyncDevice, touchSyncDevice } from '@/lib/sync/device-auth';
import { isReplicated } from '@/lib/sync/registry';

const MAX_BATCH = 100;
const MAX_PAYLOAD = 262_144; // 256 KB per change

export async function POST(req: NextRequest) {
  try {
    const device = await authSyncDevice(req);
    if (!device) return fail(401, 'SYNC_DEVICE_UNAUTHORIZED', 'Invalid or inactive sync device credentials.');

    const body = await req.json().catch(() => ({}));
    const raw = Array.isArray((body as any)?.changes) ? (body as any).changes : [];
    if (raw.length > MAX_BATCH) {
      return fail(400, 'SYNC_BATCH_TOO_LARGE', `A push batch may contain at most ${MAX_BATCH} changes.`);
    }

    const changes: SyncChange[] = [];
    for (const c of raw) {
      if (!c || typeof c.model !== 'string' || !isReplicated(c.model)) {
        return fail(400, 'SYNC_BAD_CHANGE', `Unknown or non-replicated model: ${String((c as any)?.model)}`);
      }
      if (c.op !== 'UPSERT' && c.op !== 'DELETE') {
        return fail(400, 'SYNC_BAD_CHANGE', `Invalid op: ${String(c.op)}`);
      }
      if (typeof c.recordId !== 'string' || !c.recordId || c.recordId.length > 64) {
        return fail(400, 'SYNC_BAD_CHANGE', 'Invalid recordId.');
      }
      if (typeof c.payload !== 'string' || !c.payload || c.payload.length > MAX_PAYLOAD) {
        return fail(400, 'SYNC_BAD_CHANGE', `Invalid payload for ${c.model}/${c.recordId}.`);
      }
      changes.push({
        ref: typeof c.ref === 'string' ? c.ref : undefined,
        model: c.model,
        recordId: c.recordId,
        op: c.op,
        payload: c.payload,
      });
    }

    if (!changes.length) return ok({ results: [], applied: 0, skipped: 0 });

    const result = await applyChanges(changes, { role: 'cloud', origin: device.id });
    await touchSyncDevice(device.id, req.headers.get('x-real-ip') || undefined);

    return ok({
      results: result.outcomes,
      applied: result.applied,
      skipped: result.skipped,
      errorCount: result.errors.length,
    });
  } catch (err) {
    console.error('[sync/push]', err);
    return fail(500, 'SYNC_PUSH_FAILED', 'The hub could not process this push. The device will retry.');
  }
}
