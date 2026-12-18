// Repent Enterprise — atomic document numbering. Developed and Powered by KINGTECH PLC.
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
} as const;
