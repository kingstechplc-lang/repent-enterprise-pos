// Repent Enterprise — replication applier: last-write-wins (updatedAt) upserts
// and tombstone deletes, applied per-change under SAVEPOINTs so one poisoned
// change can never block the pipeline. Ledger-derived columns (stock balances,
// batch quantities, loyalty points) are re-derived after each batch so
// concurrent writes from different branches converge on the truth.
// Developed and Powered by KINGSTECH PLC.
import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { isReplicated, LEDGER_DERIVED } from './registry';

export type ChangeOp = 'UPSERT' | 'DELETE';

export type SyncChange = {
  /** caller correlation id (outbox row / deferred row / push ref) */
  ref?: string;
  model: string;
  recordId: string;
  op: ChangeOp;
  /** full row JSON (DELETE payloads only need {"id": ...}) */
  payload: string;
};

export type ApplyOutcome = {
  ref?: string;
  model: string;
  recordId: string;
  status: 'APPLIED' | 'SKIPPED' | 'ERROR';
  /** present on ERROR outcomes so callers can defer the full change */
  op?: ChangeOp;
  payload?: string;
  error?: string;
};

export type ApplyOptions = {
  /** 'cloud' = hub applying a device push (changes are re-logged for other devices).
   *  'local' = branch applying a pull from the hub (never re-captured). */
  role: 'cloud' | 'local';
  /** device id credited as the origin of these changes (cloud role). */
  origin?: string;
};

export type ApplyResult = {
  outcomes: ApplyOutcome[];
  applied: number;
  skipped: number;
  errors: ApplyOutcome[];
};

// ---------------------------------------------------------------- metadata

const columnCache = new Map<string, Promise<string[]>>();

function columnsOf(model: string): Promise<string[]> {
  let p = columnCache.get(model);
  if (!p) {
    p = db
      .$queryRaw<Array<{ column_name: string }>>(
        Prisma.sql`SELECT column_name FROM information_schema.columns
                   WHERE table_schema = 'public' AND table_name = ${model}
                   ORDER BY ordinal_position`
      )
      .then((rows) => rows.map((r) => r.column_name));
    columnCache.set(model, p);
    p.catch(() => columnCache.delete(model));
  }
  return p;
}

function errMsg(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  return m.length > 300 ? m.slice(0, 300) + '…' : m;
}

// ---------------------------------------------------------------- applier

export async function applyChanges(changes: SyncChange[], opts: ApplyOptions): Promise<ApplyResult> {
  const outcomes: ApplyOutcome[] = [];
  if (!changes.length) return { outcomes, applied: 0, skipped: 0, errors: [] };

  // Pre-validate: model replication membership + payload parseability.
  const valid: SyncChange[] = [];
  for (const ch of changes) {
    if (!isReplicated(ch.model)) {
      outcomes.push({ ref: ch.ref, model: ch.model, recordId: ch.recordId, status: 'ERROR', op: ch.op, payload: ch.payload, error: 'Model is not replicated' });
      continue;
    }
    if (ch.op !== 'UPSERT' && ch.op !== 'DELETE') {
      outcomes.push({ ref: ch.ref, model: ch.model, recordId: ch.recordId, status: 'ERROR', op: ch.op, payload: ch.payload, error: `Invalid op ${ch.op}` });
      continue;
    }
    if (ch.op === 'UPSERT') {
      try {
        const row = JSON.parse(ch.payload);
        if (!row || typeof row !== 'object' || !row.id) throw new Error('payload must be a row object with id');
      } catch (e) {
        outcomes.push({ ref: ch.ref, model: ch.model, recordId: ch.recordId, status: 'ERROR', op: ch.op, payload: ch.payload, error: `Bad payload: ${errMsg(e)}` });
        continue;
      }
    }
    valid.push(ch);
  }
  if (!valid.length) {
    return { outcomes, applied: 0, skipped: 0, errors: outcomes.filter((o) => o.status === 'ERROR') };
  }

  // Column lists (cached) for every model in this batch.
  const cols = new Map<string, string[]>();
  for (const m of new Set(valid.map((c) => c.model))) cols.set(m, await columnsOf(m));

  await db.$transaction(
    async (tx) => {
      if (opts.role === 'cloud' && opts.origin) {
        await tx.$executeRaw`SELECT set_config('repent.sync_origin', ${opts.origin}, true)`;
      } else {
        await tx.$executeRaw`SELECT set_config('repent.sync_bypass', 'on', true)`;
      }

      let i = 0;
      for (const ch of valid) {
        const savepoint = `sync_one_${i++}`;
        try {
          await tx.$executeRawUnsafe(`SAVEPOINT ${savepoint}`);
          let status: 'APPLIED' | 'SKIPPED';
          if (ch.op === 'DELETE') {
            const n = await tx.$executeRawUnsafe(`DELETE FROM "${ch.model}" WHERE "id" = $1`, ch.recordId);
            status = n > 0 ? 'APPLIED' : 'SKIPPED';
          } else {
            const modelCols = cols.get(ch.model)!;
            const colList = modelCols.map((c) => `"${c}"`).join(', ');
            const setList = modelCols
              .filter((c) => c !== 'id')
              .map((c) => `"${c}" = EXCLUDED."${c}"`)
              .join(', ');
            const lww = modelCols.includes('updatedAt')
              ? ` WHERE EXCLUDED."updatedAt" >= "${ch.model}"."updatedAt"`
              : '';
            const sql =
              `INSERT INTO "${ch.model}" (${colList}) ` +
              `SELECT ${colList} FROM jsonb_populate_record(NULL::"${ch.model}", $1::jsonb) ` +
              `ON CONFLICT ("id") DO UPDATE SET ${setList}${lww}`;
            const n = await tx.$executeRawUnsafe(sql, ch.payload);
            status = n > 0 ? 'APPLIED' : 'SKIPPED';
          }
          await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${savepoint}`);
          outcomes.push({ ref: ch.ref, model: ch.model, recordId: ch.recordId, status });
        } catch (e) {
          try {
            await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${savepoint}`);
            outcomes.push({ ref: ch.ref, model: ch.model, recordId: ch.recordId, status: 'ERROR', op: ch.op, payload: ch.payload, error: errMsg(e) });
          } catch (rollbackErr) {
            // The transaction itself is unusable — rethrow to abort atomically.
            console.error('[sync] apply transaction broken, aborting batch:', rollbackErr);
            throw e;
          }
        }
      }

      // Ledger re-derivation under bypass so derived writes never echo.
      await tx.$executeRaw`SELECT set_config('repent.sync_bypass', 'on', true)`;
      await recomputeDerived(tx, valid);
    },
    { timeout: 120_000, maxWait: 15_000 }
  );

  const applied = outcomes.filter((o) => o.status === 'APPLIED').length;
  const skipped = outcomes.filter((o) => o.status === 'SKIPPED').length;
  const errors = outcomes.filter((o) => o.status === 'ERROR');
  return { outcomes, applied, skipped, errors };
}

// ---------------------------------------------------------------- ledgers

async function recomputeDerived(tx: Prisma.TransactionClient, changes: SyncChange[]): Promise<void> {
  const balanceTuples = new Map<string, [string, string | null, string]>(); // key -> [productId, variantId, locationId]
  const batchIds = new Set<string>();
  const loyaltyIds = new Set<string>();

  for (const ch of changes) {
    if (ch.op !== 'UPSERT') continue;
    const touchesStock = LEDGER_DERIVED.balance.has(ch.model) || LEDGER_DERIVED.batch.has(ch.model);
    const touchesLoyalty = LEDGER_DERIVED.loyalty.has(ch.model);
    if (!touchesStock && !touchesLoyalty) continue;
    let row: any;
    try {
      row = JSON.parse(ch.payload);
    } catch {
      continue;
    }
    if (touchesStock && row.productId && row.locationId) {
      const variant = row.variantId ?? null;
      balanceTuples.set(`${row.productId}\u0000${variant ?? ''}\u0000${row.locationId}`, [row.productId, variant, row.locationId]);
    }
    if (touchesStock) {
      const bid = ch.model === 'StockBatch' ? row.id : row.batchId;
      if (bid) batchIds.add(bid);
    }
    if (touchesLoyalty) {
      const acc = ch.model === 'LoyaltyAccount' ? row.id : row.accountId;
      if (acc) loyaltyIds.add(acc);
    }
  }

  if (balanceTuples.size) {
    const conds = [...balanceTuples.values()].map(
      ([p, v, l]) =>
        Prisma.sql`(m."productId" = ${p} AND m."variantId" IS NOT DISTINCT FROM ${v} AND m."locationId" = ${l})`
    );
    const where = Prisma.join(conds, ' OR ');
    await tx.$executeRaw(Prisma.sql`
      UPDATE "InventoryBalance" b SET "quantity" = a.s, "updatedAt" = now()
      FROM (
        SELECT m."productId", m."variantId", m."locationId", SUM(m."quantity") AS s
        FROM "StockMovement" m WHERE ${where}
        GROUP BY 1, 2, 3
      ) a
      WHERE b."productId" = a."productId"
        AND b."variantId" IS NOT DISTINCT FROM a."variantId"
        AND b."locationId" = a."locationId"`);
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "InventoryBalance" ("id", "productId", "variantId", "locationId", "quantity", "reserved", "updatedAt")
      SELECT md5(random()::text || clock_timestamp()::text), a."productId", a."variantId", a."locationId", a.s, 0, now()
      FROM (
        SELECT m."productId", m."variantId", m."locationId", SUM(m."quantity") AS s
        FROM "StockMovement" m WHERE ${where}
        GROUP BY 1, 2, 3
      ) a
      WHERE a.s <> 0 AND NOT EXISTS (
        SELECT 1 FROM "InventoryBalance" b
        WHERE b."productId" = a."productId"
          AND b."variantId" IS NOT DISTINCT FROM a."variantId"
          AND b."locationId" = a."locationId"
      )`);
  }

  if (batchIds.size) {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "StockBatch" sb SET "qtyRemaining" = a.s, "updatedAt" = now()
      FROM (
        SELECT "batchId", SUM("quantity") AS s
        FROM "StockMovement" WHERE "batchId" IN (${Prisma.join([...batchIds])})
        GROUP BY 1
      ) a
      WHERE sb."id" = a."batchId"`);
  }

  if (loyaltyIds.size) {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "LoyaltyAccount" la SET "pointsBalance" = a.s, "updatedAt" = now()
      FROM (
        SELECT "accountId", SUM("points") AS s
        FROM "LoyaltyTransaction" WHERE "accountId" IN (${Prisma.join([...loyaltyIds])})
        GROUP BY 1
      ) a
      WHERE la."id" = a."accountId"`);
  }
}
