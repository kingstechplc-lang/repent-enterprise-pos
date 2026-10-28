// Repent Enterprise — atomic document numbering. Developed and Powered by KINGSTECH PLC.
import { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

/** Atomically increments a per-org counter and returns a formatted code, e.g. RCP-000042. */
export async function nextCode(tx: Tx, orgId: string, key: string, prefix: string, pad = 6): Promise<string> {
  const counter = await tx.counter.upsert({
    where: { orgId_key: { orgId, key } },
    create: { orgId, key, value: 1 },
    update: { value: { increment: 1 } },
  });
  return `${prefix}-${String(counter.value).padStart(pad, '0')}`;
}

export const CODE_PREFIX = {
  sale: ['SALE', 'RCP'],
  return: ['RETURN', 'RET'],
  po: ['PO', 'PO'],
  gr: ['GR', 'GR'],
  transfer: ['TRANSFER', 'TRF'],
  stocktake: ['STOCKTAKE', 'CNT'],
  wholesale: ['WSO', 'WSO'],
  invoice: ['INVOICE', 'INV'],
  creditNote: ['CREDITNOTE', 'CN'],
  expense: [],
} as const;
