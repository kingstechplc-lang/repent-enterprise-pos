// Repent Enterprise — atomic document numbering. Developed and Powered by KINGSTECH PLC.
//
// OFFLINE-SAFE NUMBERING: on a branch laptop (APP_MODE=local with a device
// code tag) every counter is namespaced to that device and the generated code
// embeds the tag — RCP-TMA-000042. Codes are then globally unique by
// construction: two offline branches can never mint the same receipt number,
// and the cloud hub keeps its legacy format (RCP-000042).
import { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

/** The device code tag (empty on the cloud hub and standalone installs). */
export function deviceCodeTag(): string {
  return (process.env.SYNC_CODE_TAG || '').trim().toUpperCase();
}

/** Atomically increments a counter and returns a formatted code, e.g. RCP-000042
 *  (cloud/standalone) or RCP-TMA-000042 (branch device with code tag TMA). */
export async function nextCode(tx: Tx, orgId: string, key: string, prefix: string, pad = 6): Promise<string> {
  const tag = deviceCodeTag();
  const counterKey = tag ? `${key}#${tag}` : key;
  const counter = await tx.counter.upsert({
    where: { orgId_key: { orgId, key: counterKey } },
    create: { orgId, key: counterKey, value: 1 },
    update: { value: { increment: 1 } },
  });
  const n = String(counter.value).padStart(pad, '0');
  return tag ? `${prefix}-${tag}-${n}` : `${prefix}-${n}`;
}

/** MERCHANT-UNIQUE shop-order numbers (Task 48, owner request): the cloud hub
 *  mints {ORGCODE}-ORD{seq}-{year} — e.g. REP-ORD000013-2026 — instead of the
 *  generic ORD-000013. A generic number is easy to guess/forge in a social
 *  engineering attempt; the org code + year make every number unmistakably
 *  THIS business's. The ORG code derives from the organization's own name
 *  (first 3 letters/digits, uppercased — "Repent Enterprise" → REP) so each
 *  tenant gets its own namespace automatically. The sequence CONTINUES the
 *  existing SHOPORDER counter (old orders keep their ORD-000001… form — the
 *  two shapes can never collide) and the year is the placement year (Ghana is
 *  UTC+0, so UTC year == local year). Defensive: on a tagged branch device
 *  (which never serves the public shop in practice) the collision-unique
 *  legacy device form is kept verbatim. */
export async function nextShopOrderNumber(tx: Tx, orgId: string): Promise<string> {
  const [key, prefix] = CODE_PREFIX.shopOrder;
  const legacy = await nextCode(tx, orgId, key, prefix);
  if (deviceCodeTag()) return legacy;
  const digits = legacy.split('-').pop() ?? '000001';
  const org = await tx.organization.findUnique({ where: { id: orgId }, select: { name: true } });
  const code = (org?.name ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3) || 'SHOP';
  return `${code}-ORD${digits}-${new Date().getUTCFullYear()}`;
}

/** MERCHANT-UNIQUE parcel numbers (Task 54): same namespace discipline as
 * shop-order numbers — {ORGCODE}-PCL{seq}-{year}, e.g. REP-PCL000001-2026,
 * minted from the SHOPPARCEL counter and continuing it across years. A
 * parcel code is what the label barcode + QR encode, so it must be
 * unmistakably THIS business's (anti-forgery) and stable forever. On a
 * tagged branch device the collision-unique legacy device form is kept. */
export async function nextShopParcelNumber(tx: Tx, orgId: string): Promise<string> {
  const [key, prefix] = CODE_PREFIX.shopParcel;
  const legacy = await nextCode(tx, orgId, key, prefix);
  if (deviceCodeTag()) return legacy;
  const digits = legacy.split('-').pop() ?? '000001';
  const org = await tx.organization.findUnique({ where: { id: orgId }, select: { name: true } });
  const code = (org?.name ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3) || 'SHOP';
  return `${code}-PCL${digits}-${new Date().getUTCFullYear()}`;
}

export const CODE_PREFIX = {
  sale: ['SALE', 'RCP'],
  return: ['RETURN', 'RET'],
  po: ['PO', 'PO'],
  gr: ['GR', 'GR'],
  transfer: ['TRANSFER', 'TRF'],
  outreach: ['OUTREACH', 'OTR'],
  stocktake: ['STOCKTAKE', 'CNT'],
  wholesale: ['WSO', 'WSO'],
  invoice: ['INVOICE', 'INV'],
  creditNote: ['CREDITNOTE', 'CN'],
  expense: [],
  shopOrder: ['SHOPORDER', 'ORD'],
  shopParcel: ['SHOPPARCEL', 'PCL'],
} as const;
