// Repent Enterprise — shared enum-like constants (String columns in DB, validated here).
// Developed and Powered by KINGSTECH PLC.

export const SALE_STATUS = ['COMPLETED', 'PARTIALLY_RETURNED', 'RETURNED', 'VOID', 'PENDING_PAYMENT', 'CANCELLED'] as const;
export const GATEWAY_PAYMENT_STATUS = ['pending', 'processing', 'successful', 'failed', 'cancelled', 'expired', 'reversed'] as const;
export const PAYMENT_METHOD_TYPES = ['CASH', 'CARD', 'MOMO', 'BANK', 'CREDIT', 'LOYALTY'] as const;
export const PAYMENT_STATUS = ['CONFIRMED', 'PENDING_VERIFICATION'] as const;
export const SALE_RETURN_CONDITIONS = ['GOOD', 'DAMAGED', 'EXPIRED'] as const;
export const REFUND_METHODS = ['CASH', 'CREDIT_NOTE', 'ORIGINAL_METHOD'] as const;
export const STOCK_MOVEMENT_TYPES = [
  'OPENING', 'PURCHASE', 'SALE', 'RETURN_IN', 'RETURN_OUT', 'TRANSFER_OUT', 'TRANSFER_IN',
  'ADJUSTMENT', 'WRITE_OFF', 'DAMAGE', 'STOCKTAKE', 'REPLENISH',
] as const;
export const BATCH_STATUS = ['ACTIVE', 'QUARANTINED', 'EXPIRED', 'WRITE_OFF'] as const;
export const STOCK_LOCATION_TYPES = ['SALES_FLOOR', 'STORAGE', 'RECEIVING', 'QUARANTINE', 'PICKING', 'PACKING', 'DISPATCH', 'STAGING'] as const;
export const WAREHOUSE_TYPES = ['CENTRAL', 'BRANCH'] as const;
export const TRANSFER_STATUS = ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'DISPATCHED', 'IN_TRANSIT', 'RECEIVED', 'COMPLETED', 'CANCELLED'] as const;
export const OUTREACH_STATUS = ['PLANNED', 'ACTIVE', 'RETURNED', 'COMPLETED', 'CANCELLED'] as const;
export const STOCKTAKE_STATUS = ['DRAFT', 'IN_PROGRESS', 'REVIEW', 'APPROVED', 'CANCELLED'] as const;
export const PO_STATUS = ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'] as const;
export const CUSTOMER_TYPES = ['RETAIL', 'WHOLESALE'] as const;
export const WHOLESALE_STATUS = ['ACTIVE', 'HOLD', 'INACTIVE'] as const;
export const WHOLESALE_ORDER_TYPE = ['QUOTE', 'ORDER'] as const;
export const WHOLESALE_ORDER_STATUS = [
  'DRAFT', 'QUOTED', 'SUBMITTED', 'APPROVED', 'REJECTED', 'PICKING', 'PACKED',
  'DISPATCHED', 'DELIVERED', 'INVOICED', 'COMPLETED', 'CANCELLED',
] as const;
export const INVOICE_STATUS = ['UNPAID', 'PARTIALLY_PAID', 'PAID', 'VOID'] as const;
export const EXPENSE_STATUS = ['SUBMITTED', 'APPROVED', 'PAID', 'REJECTED'] as const;
export const JOURNAL_STATUS = ['POSTED', 'REVERSED'] as const;
export const ACCOUNT_TYPES = ['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'] as const;
export const JOURNEY_STAGES = ['ANTENATAL', 'POSTNATAL', 'INFANT_CARE', 'TODDLER_FAMILY', 'COMPLETED'] as const;
export const CONSENT_TYPES = ['JOURNEY', 'MARKETING', 'REMINDERS'] as const;
export const LOYALTY_TX_TYPES = ['EARN', 'REDEEM', 'REVERSE', 'ADJUST', 'EXPIRE'] as const;
export const PROMOTION_TYPES = ['PERCENT', 'FIXED'] as const;
export const PROMOTION_SCOPES = ['ALL', 'CATEGORY', 'PRODUCT'] as const;
export const REGISTER_SESSION_STATUS = ['OPEN', 'CLOSED'] as const;
export const CASH_MOVEMENT_TYPES = ['PAYIN', 'PAYOUT'] as const;
export const SYNC_CONFLICT_STATUS = ['PENDING', 'RESOLVED'] as const;
export const PARKED_SALE_STATUS = ['PARKED', 'RESUMED', 'CANCELLED'] as const;
export const NOTIFICATION_TYPES = ['INFO', 'WARNING', 'CRITICAL', 'SYNC'] as const;

export const JOURNEY_STAGE_LABELS: Record<string, string> = {
  ANTENATAL: 'Expectant Mother / Antenatal',
  POSTNATAL: 'New Mother / Postnatal',
  INFANT_CARE: 'Infant & Newborn Care',
  TODDLER_FAMILY: 'Toddler & Family Care',
  COMPLETED: 'Completed / Archived',
};

export const STATUS_COLORS: Record<string, string> = {
  COMPLETED: 'bg-emerald-100 text-emerald-800',
  APPROVED: 'bg-emerald-100 text-emerald-800',
  RECEIVED: 'bg-emerald-100 text-emerald-800',
  PAID: 'bg-emerald-100 text-emerald-800',
  DELIVERED: 'bg-emerald-100 text-emerald-800',
  ACTIVE: 'bg-emerald-100 text-emerald-800',
  CONFIRMED: 'bg-emerald-100 text-emerald-800',
  DRAFT: 'bg-slate-100 text-slate-700',
  SUBMITTED: 'bg-amber-100 text-amber-800',
  QUOTED: 'bg-amber-100 text-amber-800',
  IN_PROGRESS: 'bg-amber-100 text-amber-800',
  PICKING: 'bg-amber-100 text-amber-800',
  REVIEW: 'bg-amber-100 text-amber-800',
  PARTIALLY_RETURNED: 'bg-amber-100 text-amber-800',
  PARTIALLY_RECEIVED: 'bg-amber-100 text-amber-800',
  PARTIALLY_PAID: 'bg-amber-100 text-amber-800',
  PENDING_VERIFICATION: 'bg-amber-100 text-amber-800',
  UNPAID: 'bg-rose-100 text-rose-800',
  REJECTED: 'bg-rose-100 text-rose-800',
  CANCELLED: 'bg-rose-100 text-rose-800',
  HOLD: 'bg-rose-100 text-rose-800',
  VOID: 'bg-rose-100 text-rose-800',
  EXPIRED: 'bg-rose-100 text-rose-800',
  DISPATCHED: 'bg-sky-100 text-sky-800',
  IN_TRANSIT: 'bg-sky-100 text-sky-800',
  OPEN: 'bg-sky-100 text-sky-800',
  SUBMITTED2: '',
};

// Standard chart-of-accounts codes (seeded; referenced by services)
export const ACC = {
  CASH: '1000',
  BANK: '1010',
  MOMO_CLEARING: '1020',
  CARD_CLEARING: '1030',
  LOYALTY_LIABILITY: '1050',
  INVENTORY: '1100',
  AR: '1200',
  AP: '2000',
  TAX_PAYABLE: '2100',
  EQUITY: '3000',
  SALES_REVENUE: '4000',
  SALES_RETURNS: '4100',
  COGS: '5000',
  WRITE_OFF: '5100',
  LOYALTY_EXPENSE: '6950',
} as const;
