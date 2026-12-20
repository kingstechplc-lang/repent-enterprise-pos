// Repent Enterprise — server-to-server replication registry.
// Defines which models replicate between the cloud hub (Vercel + Neon) and
// offline branch deployments (local PostgreSQL), in FK-safe bootstrap order.
// Developed and Powered by KINGSTECH PLC.

/**
 * Replicated models, ordered so that referenced rows (parents) are applied
 * before referencing rows (children) during a full bootstrap. Circular or
 * out-of-order arrivals are healed by the deferred-retry mechanism in
 * src/lib/sync/apply.ts, so this order is an optimization, not a hard gate.
 */
export const REPLICATED_MODELS: readonly string[] = [
  // organization & settings
  'Organization', 'Branch', 'Storefront', 'Warehouse', 'StockLocation',
  'Counter', 'Setting',
  // access control
  'Role', 'RolePermission', 'User',
  // catalog
  'Category', 'TaxCategory', 'Product', 'ProductVariant', 'PriceList', 'PriceRule',
  // purchasing
  'Supplier', 'PurchaseOrder', 'PurchaseOrderLine', 'GoodsReceipt', 'GoodsReceiptLine',
  // accounting chart (needed by expense categories / payment methods)
  'Account', 'ExpenseCategory', 'PaymentMethod',
  // customers & loyalty
  'CustomerGroup', 'Customer', 'CustomerConsent', 'CustomerJourney', 'CustomerJourneyEvent',
  'LoyaltyAccount', 'LoyaltyTransaction',
  // inventory (ledger before balances; batches after goods receipts)
  'StockBatch', 'StockMovement', 'InventoryBalance',
  // registers & tills
  'Register', 'RegisterSession', 'CashMovement', 'ParkedSale',
  // sales
  'Sale', 'SaleLine', 'SalePayment', 'SaleReturn', 'SaleReturnLine',
  // transfers & stocktakes
  'StockTransfer', 'StockTransferLine', 'Stocktake', 'StocktakeLine',
  // wholesale
  'WholesaleOrder', 'WholesaleOrderLine', 'WholesaleOrderEvent',
  'Invoice', 'CustomerPayment', 'CustomerPaymentAllocation', 'CreditNote',
  // marketing
  'Promotion', 'Bundle', 'BundleComponent',
  // finance
  'JournalEntry', 'JournalLine', 'Expense',
  // notifications, audit, conflicts
  'Notification', 'AuditLog', 'SyncConflict',
];

/**
 * Models that NEVER replicate. Auth sessions, login attempts and idempotency
 * caches are per-installation; AI artifacts are cloud-only (provider keys and
 * heavy base64 images live on the hub); the sync machinery tables themselves
 * are obviously excluded.
 */
export const LOCAL_ONLY_MODELS: readonly string[] = [
  'Session', 'LoginAttempt', 'IdempotencyRecord',
  'AiConversation', 'AiMessage', 'AiImage',
  'SyncOutbox', 'SyncLog', 'SyncState', 'SyncDeferred', 'SyncDevice',
];

/** Fast membership test for replicated models. */
export const REPLICATED = new Set<string>(REPLICATED_MODELS);

/** Models whose mutable columns can be re-derived from an append-only ledger. */
export const LEDGER_DERIVED = {
  /** InventoryBalance.quantity = SUM(StockMovement.quantity) per (product, variant, location). */
  balance: new Set(['StockMovement', 'InventoryBalance']),
  /** StockBatch.qtyRemaining = SUM(StockMovement.quantity) per batchId. */
  batch: new Set(['StockMovement', 'StockBatch']),
  /** LoyaltyAccount.pointsBalance = SUM(LoyaltyTransaction.points) per account. */
  loyalty: new Set(['LoyaltyTransaction', 'LoyaltyAccount']),
} as const;

export function isReplicated(model: string): boolean {
  return REPLICATED.has(model);
}

/** Prisma table name = model name (no @@map is used anywhere in this schema). */
export function tableOf(model: string): string {
  return `"${model}"`;
}
