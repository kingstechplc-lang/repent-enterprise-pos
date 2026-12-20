// Repent Enterprise — hub pull endpoint. Three modes:
//   { handshake: true }                    → current max seq + replicated models
//   { bootstrap: { model, afterId? } }     → full-table snapshot page (new device)
//   { cursor, limit }                      → foreign changes since cursor
// The cursor/max-seq pair is read inside one REPEATABLE READ transaction so a
// device can never skip a change that commits mid-pull.
// Developed and Powered by KINGSTECH PLC.
import { NextRequest } from 'next/server';
import { Prisma } from '@prisma/client';
import { ok, fail } from '@/lib/api';
import { db } from '@/lib/db';
import { authSyncDevice, touchSyncDevice } from '@/lib/sync/device-auth';
import { isReplicated, REPLICATED_MODELS } from '@/lib/sync/registry';

const BOOTSTRAP_PAGE = 200;
const MAX_PULL_LIMIT = 500;

export async function POST(req: NextRequest) {
  try {
    const device = await authSyncDevice(req);
    if (!device) return fail(401, 'SYNC_DEVICE_UNAUTHORIZED', 'Invalid or inactive sync device credentials.');
    await touchSyncDevice(device.id, req.headers.get('x-real-ip') || undefined);

    const body = await req.json().catch(() => ({}));

    // ---- handshake: give a fresh device its bootstrap plan + starting cursor
    if ((body as any)?.handshake) {
      const { maxSeq } = await db.$transaction(
        async (tx) => {
          const r = await tx.$queryRaw<Array<{ max: bigint | null }>>`SELECT MAX(seq) AS max FROM "SyncLog"`;
          return { maxSeq: r[0]?.max ?? BigInt(0) };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
      );
      return ok({
        maxSeq: maxSeq.toString(),
        models: REPLICATED_MODELS,
        serverTime: new Date().toISOString(),
      });
    }

    // ---- bootstrap: full-table snapshot pages for a brand-new installation
    const bs = (body as any)?.bootstrap;
    if (bs && typeof bs.model === 'string') {
      const model = bs.model;
      if (!isReplicated(model)) return fail(400, 'SYNC_BAD_MODEL', `Model is not replicated: ${model}`);
      const afterId = typeof bs.afterId === 'string' && bs.afterId.length <= 64 ? bs.afterId : '';
      const rows = await db.$queryRaw<Array<{ id: string; payload: string }>>(
        Prisma.sql`SELECT t."id" AS id, to_jsonb(t)::text AS payload
                   FROM ${Prisma.raw(`"${model}"`)} t
                   WHERE t."id" > ${afterId}
                   ORDER BY t."id" ASC
                   LIMIT ${BOOTSTRAP_PAGE + 1}`
      );
      const hasMore = rows.length > BOOTSTRAP_PAGE;
      const page = hasMore ? rows.slice(0, BOOTSTRAP_PAGE) : rows;
      return ok({
        changes: page.map((r) => ({ model, recordId: r.id, op: 'UPSERT', payload: r.payload })),
        hasMore,
        lastId: page.length ? page[page.length - 1].id : afterId,
      });
    }

    // ---- incremental: foreign changes strictly after the cursor
    const cursorRaw = String((body as any)?.cursor ?? '0');
    if (!/^\d+$/.test(cursorRaw)) return fail(400, 'SYNC_BAD_CURSOR', 'Cursor must be a non-negative integer.');
    const cursor = BigInt(cursorRaw);
    const limit = Math.min(MAX_PULL_LIMIT, Math.max(1, Number((body as any)?.limit) || 200));

    const res = await db.$transaction(
      async (tx) => {
        const rows = await tx.$queryRaw<
          Array<{ seq: bigint; model: string; recordId: string; op: string; payload: string }>
        >(
          Prisma.sql`SELECT seq, model, "recordId", op, payload
                     FROM "SyncLog"
                     WHERE seq > ${cursor} AND origin <> ${device.id}
                     ORDER BY seq ASC
                     LIMIT ${limit + 1}`
        );
        const maxRow = await tx.$queryRaw<Array<{ max: bigint | null }>>`SELECT MAX(seq) AS max FROM "SyncLog"`;
        return { rows, globalMax: maxRow[0]?.max ?? BigInt(0) };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
    );

    const hasMore = res.rows.length > limit;
    const page = hasMore ? res.rows.slice(0, limit) : res.rows;
    const lastSeq = page.length ? page[page.length - 1].seq : null;
    const maxSeq = lastSeq !== null ? lastSeq : res.globalMax;

    return ok({
      changes: page.map((r) => ({
        seq: r.seq.toString(),
        model: r.model,
        recordId: r.recordId,
        op: r.op,
        payload: r.payload,
      })),
      hasMore,
      maxSeq: maxSeq.toString(),
    });
  } catch (err) {
    console.error('[sync/pull]', err);
    return fail(500, 'SYNC_PULL_FAILED', 'The hub could not serve this pull. The device will retry.');
  }
}
