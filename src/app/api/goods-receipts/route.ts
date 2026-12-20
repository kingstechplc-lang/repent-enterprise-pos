// Repent Enterprise — goods receipts register: paginated, filterable history.
// Developed and Powered by KINGSTECH PLC.
import { route, pagination, listResponse } from '@/lib/api';
import { db } from '@/lib/db';

export const GET = route({ permission: 'purchases.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const { page, pageSize, take, skip } = pagination(ctx.searchParams);
  const q = ctx.searchParams.get('q')?.trim() ?? '';
  const supplierId = ctx.searchParams.get('supplierId')?.trim() ?? '';
  const dateFromRaw = ctx.searchParams.get('dateFrom')?.trim() ?? '';
  const dateToRaw = ctx.searchParams.get('dateTo')?.trim() ?? '';

  const dateFrom = dateFromRaw ? new Date(dateFromRaw.length === 10 ? `${dateFromRaw}T00:00:00.000Z` : dateFromRaw) : null;
  const dateTo = dateToRaw ? new Date(dateToRaw.length === 10 ? `${dateToRaw}T23:59:59.999Z` : dateToRaw) : null;

  const where = {
    orgId,
    ...(q ? { OR: [
      { code: { contains: q, mode: 'insensitive' } },
      { purchaseOrder: { code: { contains: q, mode: 'insensitive' } } },
      { supplier: { name: { contains: q, mode: 'insensitive' } } },
    ] } : {}),
    ...(supplierId ? { supplierId } : {}),
    ...((dateFrom || dateTo) ? {
      receivedAt: {
        ...(dateFrom && !Number.isNaN(dateFrom.getTime()) ? { gte: dateFrom } : {}),
        ...(dateTo && !Number.isNaN(dateTo.getTime()) ? { lte: dateTo } : {}),
      },
    } : {}),
  };

  const [total, receipts] = await Promise.all([
    db.goodsReceipt.count({ where }),
    db.goodsReceipt.findMany({
      where,
      orderBy: { receivedAt: 'desc' },
      skip,
      take,
      include: {
        supplier: { select: { id: true, name: true } },
        location: { select: { id: true, name: true, code: true } },
        receiver: { select: { id: true, name: true } },
        purchaseOrder: { select: { id: true, code: true } },
        lines: { include: { product: { select: { name: true, sku: true } } } },
      },
    }),
  ]);

  const items = receipts.map((gr) => ({
    id: gr.id,
    code: gr.code,
    receivedAt: gr.receivedAt,
    total: gr.total,
    notes: gr.notes,
    status: gr.status,
    supplierId: gr.supplier.id,
    supplierName: gr.supplier.name,
    locationId: gr.location.id,
    locationName: gr.location.name,
    receivedById: gr.receiver?.id ?? null,
    receivedByName: gr.receiver?.name ?? null,
    purchaseOrderId: gr.purchaseOrder?.id ?? null,
    purchaseOrderCode: gr.purchaseOrder?.code ?? null,
    lineCount: gr.lines.length,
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
  }));

  return listResponse(items, total, page, pageSize);
});
