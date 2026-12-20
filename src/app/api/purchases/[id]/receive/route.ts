// Repent Enterprise — goods receiving against an approved purchase order.
// Atomic: GR + lines + stock movements (PURCHASE, batch-aware) + journal + PO status.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { nextCode } from '@/lib/numbering';
import { applyStockMovement } from '@/lib/inventory';
import { postGoodsReceiptJournal } from '@/lib/accounting';

const OVERAGE_ALLOWANCE_PCT = 0.05; // 5% small overage tolerance per PO line

const receiveLineSchema = z.object({
  poLineId: z.string().min(1),
  qtyReceived: z.number().int().positive('Received quantity must be greater than zero').max(1_000_000),
  qtyRejected: z.number().int().min(0).max(1_000_000).default(0),
  rejectReason: z.string().trim().max(300).nullish(),
  batchNumber: z.string().trim().max(80).nullish(),
  expiryDate: z.string().min(4).nullish(),
  mfgDate: z.string().min(4).nullish(),
  unitCost: z.number().int().min(0).nullish(),
});

const receiveSchema = z.object({
  locationId: z.string().min(1, 'A receiving location is required'),
  notes: z.string().trim().max(500).nullish(),
  lines: z.array(receiveLineSchema).min(1, 'Add at least one line to receive'),
});

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value.length === 10 ? `${value}T00:00:00.000Z` : value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export const POST = route({ permission: 'warehouse.receiving.create' }, async (ctx) => {
  const input = validate(receiveSchema, ctx.body);
  const orgId = ctx.user.orgId!;
  const userId = ctx.user.id;
  const poId = ctx.params.id;

  const lineIds = input.lines.map((l) => l.poLineId);
  if (new Set(lineIds).size !== lineIds.length) {
    throw new ApiError(400, 'DUPLICATE_LINES', 'The same purchase order line appears more than once in this receipt.');
  }

  const result = await db.$transaction(async (tx) => {
    // (a) Validate the PO is receivable
    const po = await tx.purchaseOrder.findFirst({
      where: { id: poId, orgId },
      include: {
        supplier: { select: { id: true, name: true } },
        lines: { include: { product: true } },
      },
    });
    if (!po) throw new ApiError(404, 'NOT_FOUND', 'Purchase order not found.');
    if (po.status !== 'APPROVED' && po.status !== 'PARTIALLY_RECEIVED') {
      throw new ApiError(400, 'INVALID_STATUS', `Goods can only be received against APPROVED or PARTIALLY_RECEIVED purchase orders (current: ${po.status}).`);
    }

    const location = await tx.stockLocation.findFirst({ where: { id: input.locationId, orgId } });
    if (!location || !location.isActive) throw new ApiError(400, 'LOCATION_INVALID', 'Receiving location not found or inactive.');

    const poLineMap = new Map(po.lines.map((l) => [l.id, l]));

    // (c) Create the goods receipt shell first (total filled after line processing)
    const grCode = await nextCode(tx, orgId, 'gr', 'GR');
    const gr = await tx.goodsReceipt.create({
      data: {
        orgId,
        purchaseOrderId: po.id,
        supplierId: po.supplierId,
        locationId: location.id,
        code: grCode,
        receivedBy: userId,
        notes: input.notes ?? null,
        status: 'POSTED',
        total: 0,
      },
    });

    let receiptTotal = 0;
    const processedLines: {
      poLineId: string; productName: string; sku: string; qtyReceived: number; qtyRejected: number;
      unitCost: number; batchNumber: string | null; batchId: string | null; expiryDate: Date | null; lineTotal: number;
    }[] = [];

    for (const line of input.lines) {
      const poLine = poLineMap.get(line.poLineId);
      if (!poLine) throw new ApiError(400, 'LINE_INVALID', 'A receipt line does not belong to this purchase order.');
      const product = poLine.product;

      // (b) Cumulative overage check: existing + new <= ordered + 5% allowance
      const allowance = Math.floor(poLine.qtyOrdered * OVERAGE_ALLOWANCE_PCT);
      const maxAllowed = poLine.qtyOrdered + allowance;
      const cumulative = poLine.qtyReceived + line.qtyReceived;
      if (cumulative > maxAllowed) {
        throw new ApiError(400, 'OVERAGE_EXCEEDED', `Cannot receive ${line.qtyReceived} of ${product.name}: ordered ${poLine.qtyOrdered}, already received ${poLine.qtyReceived}, overage allowance is ${allowance} (max ${maxAllowed}).`);
      }

      const unitCost = line.unitCost ?? poLine.unitCost;
      const expiryDate = parseDate(line.expiryDate);
      const mfgDate = parseDate(line.mfgDate);
      if (line.expiryDate && !expiryDate) throw new ApiError(400, 'VALIDATION_ERROR', `Expiry date for ${product.name} is invalid.`);
      if (line.mfgDate && !mfgDate) throw new ApiError(400, 'VALIDATION_ERROR', `Manufacturing date for ${product.name} is invalid.`);
      if (line.qtyRejected > 0 && !line.rejectReason) {
        throw new ApiError(400, 'REJECT_REASON_REQUIRED', `A reject reason is required for rejected units of ${product.name}.`);
      }

      // (d) Batch handling — expiry-tracked products MUST carry a batch number
      let batchId: string | null = null;
      if (product.trackBatches) {
        if (!line.batchNumber) {
          throw new ApiError(400, 'BATCH_REQUIRED', `${product.name} is batch/expiry-tracked: a batch number is required to receive it.`);
        }
        const existingBatch = await tx.stockBatch.findUnique({
          where: { productId_locationId_batchNumber: { productId: product.id, locationId: location.id, batchNumber: line.batchNumber } },
        });
        if (existingBatch) {
          // NOTE: qtyRemaining is incremented by applyStockMovement below — only refresh metadata here.
          const updated = await tx.stockBatch.update({
            where: { id: existingBatch.id },
            data: {
              ...(expiryDate ? { expiryDate } : {}),
              ...(mfgDate ? { mfgDate } : {}),
              ...(unitCost > 0 ? { costPrice: unitCost } : {}),
              supplierId: po.supplierId,
              goodsReceiptId: gr.id,
            },
          });
          batchId = updated.id;
        } else {
          // Created with zero qty — applyStockMovement below fills it (single source of truth).
          const created = await tx.stockBatch.create({
            data: {
              productId: product.id,
              locationId: location.id,
              batchNumber: line.batchNumber,
              expiryDate,
              mfgDate,
              qtyRemaining: 0,
              status: 'ACTIVE',
              costPrice: unitCost > 0 ? unitCost : null,
              supplierId: po.supplierId,
              goodsReceiptId: gr.id,
            },
          });
          batchId = created.id;
        }
      }

      // (c) Goods receipt line
      const grLine = await tx.goodsReceiptLine.create({
        data: {
          goodsReceiptId: gr.id,
          purchaseOrderLineId: poLine.id,
          productId: product.id,
          qtyReceived: line.qtyReceived,
          qtyRejected: line.qtyRejected,
          rejectReason: line.rejectReason ?? null,
          batchNumber: line.batchNumber ?? null,
          expiryDate,
          mfgDate,
          unitCost,
        },
      });
      void grLine;

      // (d) Stock into the receiving location — weighted-average cost updated inside
      await applyStockMovement(tx, {
        orgId,
        productId: product.id,
        locationId: location.id,
        batchId,
        type: 'PURCHASE',
        quantity: line.qtyReceived,
        refType: 'GoodsReceipt',
        refId: gr.id,
        reason: `GR ${grCode} · PO ${po.code}`,
        userId,
        unitCost,
      });

      // (b) Update cumulative received on the PO line
      await tx.purchaseOrderLine.update({
        where: { id: poLine.id },
        data: { qtyReceived: cumulative },
      });

      receiptTotal += line.qtyReceived * unitCost;
      processedLines.push({
        poLineId: poLine.id,
        productName: product.name,
        sku: product.sku,
        qtyReceived: line.qtyReceived,
        qtyRejected: line.qtyRejected,
        unitCost,
        batchNumber: line.batchNumber ?? null,
        batchId,
        expiryDate,
        lineTotal: line.qtyReceived * unitCost,
      });
    }

    // (c) Finalize receipt total
    await tx.goodsReceipt.update({ where: { id: gr.id }, data: { total: receiptTotal } });

    // (e) Double-entry: Inventory debit / Accounts-payable credit
    await postGoodsReceiptJournal(tx, { orgId, grId: gr.id, grCode, total: receiptTotal, userId });

    // (f) Roll the PO status forward
    const freshLines = await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: po.id } });
    const allComplete = freshLines.every((l) => l.qtyReceived >= l.qtyOrdered);
    const newStatus = allComplete ? 'RECEIVED' : 'PARTIALLY_RECEIVED';
    await tx.purchaseOrder.update({ where: { id: po.id }, data: { status: newStatus } });

    return {
      grId: gr.id, grCode, poCode: po.code, poStatus: newStatus,
      locationName: location.name, supplierName: po.supplier.name,
      total: receiptTotal, lines: processedLines,
    };
  }, { timeout: 30000 });

  await audit({
    orgId, userId,
    action: 'purchase.received', entityType: 'GoodsReceipt', entityId: result.grId,
    meta: {
      grCode: result.grCode, poCode: result.poCode, poStatus: result.poStatus,
      total: result.total, lines: result.lines.length,
      location: result.locationName, supplier: result.supplierName,
    },
  });

  return result;
});

export const GET = route({ permission: 'purchases.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const poId = ctx.params.id;

  const po = await db.purchaseOrder.findFirst({ where: { id: poId, orgId }, select: { id: true } });
  if (!po) throw new ApiError(404, 'NOT_FOUND', 'Purchase order not found.');

  const receipts = await db.goodsReceipt.findMany({
    where: { purchaseOrderId: poId },
    orderBy: { receivedAt: 'desc' },
    include: {
      location: { select: { name: true } },
      receiver: { select: { name: true } },
      lines: { include: { product: { select: { name: true, sku: true } } } },
    },
  });

  return {
    items: receipts.map((gr) => ({
      id: gr.id,
      code: gr.code,
      receivedAt: gr.receivedAt,
      total: gr.total,
      notes: gr.notes,
      status: gr.status,
      locationName: gr.location.name,
      receivedByName: gr.receiver?.name ?? null,
      lines: gr.lines.map((l) => ({
        id: l.id,
        productName: l.product.name,
        sku: l.product.sku,
        qtyReceived: l.qtyReceived,
        qtyRejected: l.qtyRejected,
        rejectReason: l.rejectReason,
        batchNumber: l.batchNumber,
        expiryDate: l.expiryDate,
        unitCost: l.unitCost,
        lineTotal: l.qtyReceived * l.unitCost,
      })),
    })),
  };
});
