// Repent Enterprise — permanent branding helpers.
// Developed and Powered by KINGSTECH PLC.

/**
 * The permanent credit line, printed at the bottom of EVERY receipt —
 * browser-printed receipts (POS checkout, sale detail, refund receipts),
 * raw thermal/ESC-POS receipts and device test slips. It is NOT editable:
 * the owner-editable "custom receipt message" in Settings prints above it,
 * and nothing in the product can remove or reword this line.
 *
 * Owner directive (2026-11-05): this credit must always be available on
 * receipts — it used to live inside the editable receipt-footer setting,
 * where it could be edited away. It is now fixed in code.
 */
export const BRAND_CREDIT = 'Developed and Powered by KINGSTECH PLC';

/**
 * The owner's custom (editable) receipt-message lines. Any line mentioning
 * KINGSTECH (in either spelling — including the old "KINGSTECH" form) is
 * dropped: early installs seeded the credit INSIDE the editable footer,
 * and branch laptops replicate that stored value in their local databases —
 * without this guard, receipts would print the credit twice now that it is
 * also a fixed line.
 */
export function customFooterLines(footer: string | null | undefined): string[] {
  return (footer ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/kings?tech/i.test(l));
}
