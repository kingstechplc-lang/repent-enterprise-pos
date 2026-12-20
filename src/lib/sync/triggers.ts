// Repent Enterprise — change-capture triggers + idempotent sync schema DDL.
// A Postgres trigger on every replicated table captures each INSERT / UPDATE /
// DELETE into SyncOutbox (local mode, pending upload) or SyncLog (cloud hub
// mode, change log for devices). Trigger-capture is used instead of Prisma
// extensions because it is atomic with the business write — a rolled-back
// transaction can never leave a phantom change behind.
// Developed and Powered by KINGSTECH PLC.
import { db } from '@/lib/db';
import { REPLICATED_MODELS } from './registry';

export type SyncRole = 'cloud' | 'local';

/** Models that gained `updatedAt` in the replication release (idempotent ALTERs). */
export const UPDATED_AT_MODELS: readonly string[] = [
  'Counter', 'Setting', 'Warehouse', 'StockLocation', 'Category', 'TaxCategory',
  'Role', 'RolePermission', 'ProductVariant', 'PriceList', 'PriceRule',
  'InventoryBalance', 'StockMovement', 'StockBatch', 'StockTransferLine',
  'Stocktake', 'StocktakeLine', 'Supplier', 'PurchaseOrderLine', 'GoodsReceipt',
  'GoodsReceiptLine', 'SupplierPayment', 'Register', 'RegisterSession',
  'CashMovement', 'ParkedSale', 'SaleLine', 'SalePayment', 'SaleReturn',
  'SaleReturnLine', 'CustomerGroup', 'CustomerConsent', 'CustomerJourneyEvent',
  'LoyaltyAccount', 'LoyaltyTransaction', 'WholesaleOrderLine',
  'WholesaleOrderEvent', 'Invoice', 'CustomerPayment', 'CustomerPaymentAllocation',
  'CreditNote', 'Promotion', 'Bundle', 'BundleComponent', 'Account',
  'JournalEntry', 'JournalLine', 'ExpenseCategory', 'Expense', 'PaymentMethod',
  'Notification', 'AuditLog', 'SyncConflict',
];

/** Column types exactly as `prisma db push` would create them (drift-free). */
const SYNC_TABLE_DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "SyncOutbox" (
    "id" BIGSERIAL PRIMARY KEY,
    "model" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "op" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS "SyncOutbox_model_recordId_idx" ON "SyncOutbox"("model", "recordId")`,
  `CREATE TABLE IF NOT EXISTS "SyncLog" (
    "seq" BIGSERIAL PRIMARY KEY,
    "model" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "op" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "origin" TEXT NOT NULL DEFAULT 'cloud',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS "SyncLog_model_recordId_idx" ON "SyncLog"("model", "recordId")`,
  `CREATE TABLE IF NOT EXISTS "SyncState" (
    "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'global',
    "lastSeq" BIGINT NOT NULL DEFAULT 0,
    "bootstrapped" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'IDLE',
    "lastPushAt" TIMESTAMP(3),
    "lastPullAt" TIMESTAMP(3),
    "lastSyncAt" TIMESTAMP(3),
    "lastError" TEXT,
    "lastErrorAt" TIMESTAMP(3),
    "pushCount" INTEGER NOT NULL DEFAULT 0,
    "pullCount" INTEGER NOT NULL DEFAULT 0,
    "pendingDead" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS "SyncDeferred" (
    "id" BIGSERIAL PRIMARY KEY,
    "model" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "op" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "seq" BIGINT NOT NULL DEFAULT 0,
    "source" TEXT NOT NULL DEFAULT 'PULL',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS "SyncDeferred_model_recordId_idx" ON "SyncDeferred"("model", "recordId")`,
  `CREATE TABLE IF NOT EXISTS "SyncDevice" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "orgId" TEXT NOT NULL,
    "branchId" TEXT,
    "name" TEXT NOT NULL,
    "codeTag" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastSeenAt" TIMESTAMP(3),
    "lastSeenIp" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "SyncDevice_codeTag_key" ON "SyncDevice"("codeTag")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "SyncDevice_orgId_name_key" ON "SyncDevice"("orgId", "name")`,
];

/** Trigger function body. LOCAL writes to the outbox; CLOUD appends to the log
 *  (including device-pushed changes, tagged with the originating device). Both
 *  honor `repent.sync_bypass` (set by the applier so replicated writes are not
 *  re-captured, which would echo forever). */
function triggerFunctionSql(role: SyncRole): string {
  const insert =
    role === 'cloud'
      ? `INSERT INTO "SyncLog" ("model", "recordId", "op", "payload", "origin", "createdAt")
         VALUES (TG_ARGV[0], v_id, v_op, v_payload, COALESCE(NULLIF(current_setting('repent.sync_origin', true), ''), 'cloud'), now());`
      : `INSERT INTO "SyncOutbox" ("model", "recordId", "op", "payload", "createdAt")
         VALUES (TG_ARGV[0], v_id, v_op, v_payload, now());`;
  return `CREATE OR REPLACE FUNCTION repent_sync_capture() RETURNS trigger AS $fn$
DECLARE
  v_id text;
  v_op text;
  v_payload text;
BEGIN
  IF current_setting('repent.sync_bypass', true) = 'on' THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN
    v_id := (to_jsonb(OLD))->>'id';
    v_op := 'DELETE';
    v_payload := jsonb_build_object('id', v_id)::text;
  ELSE
    v_id := (to_jsonb(NEW))->>'id';
    v_op := 'UPSERT';
    v_payload := to_jsonb(NEW)::text;
  END IF;
  ${insert}
  RETURN NULL;
END;
$fn$ LANGUAGE plpgsql;`;
}

export function syncInfrastructureStatements(role: SyncRole): string[] {
  const stmts: string[] = [...SYNC_TABLE_DDL];
  for (const model of UPDATED_AT_MODELS) {
    stmts.push(`ALTER TABLE "${model}" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP`);
  }
  stmts.push(triggerFunctionSql(role));
  for (const model of REPLICATED_MODELS) {
    stmts.push(`DROP TRIGGER IF EXISTS "sync_capture_${model}" ON "${model}"`);
    stmts.push(
      `CREATE TRIGGER "sync_capture_${model}" AFTER INSERT OR UPDATE OR DELETE ON "${model}" ` +
      `FOR EACH ROW EXECUTE FUNCTION repent_sync_capture('${model}')`
    );
  }
  return stmts;
}

/** Applies the full sync infrastructure idempotently. Safe to run on every
 *  boot (local) or repeatedly from the admin UI (cloud). Returns the number of
 *  statements executed. The long timeout matters on hosted databases: the
 *  default 5s transaction budget is exceeded at ~25ms round-trip per statement
 *  (Neon pooled) — the install then dies as P2028 mid-way. */
export async function ensureSyncInfrastructure(role: SyncRole): Promise<number> {
  const stmts = syncInfrastructureStatements(role);
  await db.$transaction(
    async (tx) => {
      for (const sql of stmts) {
        await tx.$executeRawUnsafe(sql);
      }
    },
    { timeout: 120_000, maxWait: 30_000 }
  );
  return stmts.length;
}
