// Repent Enterprise — sale detail: lines with returnable qty, payments with
// verification status, return history, customer/branch/cashier/register info.
// Developed and Powered by KINGSTECH PLC.
import { route, ApiError } from '@/lib/api';
import { db } from '@/lib/db';

export const GET = route({ permission: 'sales.view' }, async (ctx) => {
  const id = ctx.params.id;
  const orgId = ctx.user.orgId!;

  const sale = await db.sale.findFirst({
    where: { id, orgId },
    include: {
      branch: { select: { id: true, name: true, code: true, address: true, phone: true } },
      storefront: { select: { id: true, name: true } },
      user: { select: { id: true, name: true } },
      customer: { select: { id: true, code: true, name: true, phone: true, email: true } },
      registerSession: {
        select: {
          id: true, status: true, openedAt: true, closedAt: true, openingFloat: true,
          cashTotal: true, cardTotal: true, momoTotal: true, bankTotal: true,
          register: { select: { id: true, name: true } },
          user: { select: { id: true, name: true } },
        },
      },
      payments: { orderBy: { amount: 'desc' } },
      invoice: { select: { number: true, total: true, dueDate: true, status: true } }, // Task 61 — credit receivable on reprints
      lines: { orderBy: { productName: 'asc' } },
      returns: {
        orderBy: { createdAt: 'desc' },
        include: {
          user: { select: { id: true, name: true } },
          approver: { select: { id: true, name: true } },
          lines: true,
        },
      },
    },
  });

  if (!sale) throw new ApiError(404, 'NOT_FOUND', 'Sale not found.');
  if (ctx.user.branchId && sale.branchId !== ctx.user.branchId) {
    throw new ApiError(403, 'BRANCH_FORBIDDEN', 'You do not have access to this branch.');
  }

  // Task 61 — the credit receivable on this sale. The relation lives on the
  // Sale side (Sale.invoiceId); invoices raised before that FK discipline
  // carry only Invoice's plain saleId string — resolve those honestly too so
  // no credit sale ever reprints without its balance-due lines.
  let creditInvoice = sale.invoice;
  if (!creditInvoice) {
    creditInvoice = await db.invoice.findFirst({
      where: { saleId: sale.id },
      select: { number: true, total: true, dueDate: true, status: true },
    });
  }

  const saleLines = sale.lines;
  const lineById = new Map(saleLines.map((l) => [l.id, l]));

  return {
    id: sale.id,
    code: sale.code,
    createdAt: sale.createdAt,
    channel: sale.channel,
    status: sale.status,
    source: sale.source,
    note: sale.note,
    subtotal: sale.subtotal,
    discountTotal: sale.discountTotal,
    taxTotal: sale.taxTotal,
    total: sale.total,
    paidTotal: sale.paidTotal,
    changeDue: sale.changeDue,
    costTotal: sale.costTotal,
    loyaltyPointsEarned: sale.loyaltyPointsEarned,
    loyaltyPointsRedeemed: sale.loyaltyPointsRedeemed,
    branch: { ...sale.branch, address: sale.branch.address ?? null, phone: sale.branch.phone ?? null },
    storefrontName: sale.storefront?.name ?? null,
    cashier: sale.user,
    customer: sale.customer,
    registerSession: sale.registerSession
      ? {
          id: sale.registerSession.id,
          status: sale.registerSession.status,
          registerName: sale.registerSession.register.name,
          openedAt: sale.registerSession.openedAt,
          closedAt: sale.registerSession.closedAt,
          openingFloat: sale.registerSession.openingFloat,
          totals: {
            cash: sale.registerSession.cashTotal,
            card: sale.registerSession.cardTotal,
            momo: sale.registerSession.momoTotal,
            bank: sale.registerSession.bankTotal,
          },
          operatorName: sale.registerSession.user.name,
        }
      : null,
    lines: saleLines.map((l) => ({
      id: l.id,
      productId: l.productId,
      productName: l.productName,
      sku: l.sku,
      qty: l.qty,
      unitPrice: l.unitPrice,
      discount: l.discount,
      lineTotal: l.lineTotal,
      costPrice: l.costPrice,
      taxAmount: l.taxAmount,
      qtyReturned: l.qtyReturned,
      returnableQty: Math.max(0, l.qty - l.qtyReturned),
      batchTracked: l.batchId !== null,
    })),
    payments: sale.payments.map((p) => ({
      id: p.id,
      method: p.method,
      amount: p.amount,
      tendered: p.tendered,
      reference: p.reference,
      status: p.status,
    })),
    invoice: creditInvoice
      ? { number: creditInvoice.number, total: creditInvoice.total, dueDate: creditInvoice.dueDate, status: creditInvoice.status }
      : null,
    returns: sale.returns.map((r) => ({
      id: r.id,
      code: r.code,
      createdAt: r.createdAt,
      reason: r.reason,
      refundMethod: r.refundMethod,
      refundTotal: r.refundTotal,
      restockQty: r.restockQty,
      status: r.status,
      userName: r.user?.name ?? null,
      approverName: r.approver?.name ?? null,
      lines: r.lines.map((rl) => ({
        id: rl.id,
        saleLineId: rl.saleLineId,
        productName: lineById.get(rl.saleLineId)?.productName ?? 'Unknown item',
        qty: rl.qty,
        unitPrice: rl.unitPrice,
        lineTotal: rl.lineTotal,
        restock: rl.restock,
        condition: rl.condition,
      })),
    })),
    returnedTotal: sale.returns.reduce((s, r) => s + r.refundTotal, 0),
    netTotal: sale.total - sale.returns.reduce((s, r) => s + r.refundTotal, 0),
  };
});
