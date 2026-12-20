// Repent Enterprise — outreach field sale. Records a real Sale (channel
// OUTREACH) against a trip's loaded stock, with payment capture and journals.
// Stock is NOT moved here: it left the branch at departure and unsold units
// come back at the return step — the trip is the stock's temporary home.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { nextCode } from '@/lib/numbering';
import { postSaleJournal } from '@/lib/accounting';
import { taxPortionInclusive } from '@/lib/pricing';

const schema = z.object({
  clientRef: z.string().max(80).nullish(), // idempotency key (offline-queue ready)
  customerName: z.string().trim().max(120).nullish(),
  customerPhone: z.string().trim().max(30).nullish(),
  location: z.string().trim().max(160).nullish(), // where the sale happened
  note: z.string().trim().max(400).nullish(),
  lines: z.array(z.object({
    tripLineId: z.string().min(1),
    qty: z.number().int().positive().max(100000),
    unitPrice: z.number().int().min(0).max(1_000_000_00).nullish(), // negotiated field price (defaults to trip snapshot)
  })).min(1, 'Add at least one item to the sale.'),
  payment: z.object({
    method: z.enum(['CASH', 'MOMO', 'BANK', 'CARD']),
    amount: z.number().int().min(0).max(1_000_000_00), // amount received (>= total for CASH)
    reference: z.string().trim().max(120).nullish(), // momo ref etc.
  }),
});

// POST /api/outreach/[id]/sale — while the trip is ACTIVE.
export const POST = route({ permission: 'outreach.manage' }, async (ctx) => {
  const input = validate(schema, ctx.body);
  const orgId = ctx.user.orgId!;

  // Idempotency: a retried field sale never duplicates.
  if (input.clientRef) {
    const existing = await db.sale.findUnique({
      where: { clientRef: input.clientRef },
      select: { id: true, code: true, total: true, changeDue: true },
    });
    if (existing) return { replayed: true, code: existing.code, total: existing.total, changeDue: existing.changeDue };
  }

  const result = await db.$transaction(async (tx) => {
    const trip = await tx.outreachTrip.findFirst({
      where: { id: ctx.params.id, orgId },
      include: {
        lines: {
          include: {
            product: {
              select: { id: true, name: true, sku: true, taxCategory: { select: { rateBp: true } } },
            },
          },
        },
      },
    });
    if (!trip) throw new ApiError(404, 'NOT_FOUND', 'This outreach trip does not exist.');
    if (trip.status !== 'ACTIVE') {
      throw new ApiError(409, 'TRIP_NOT_ACTIVE', 'Field sales can only be recorded while the trip is out (ACTIVE).');
    }

    const lineMap = new Map(trip.lines.map((l) => [l.id, l]));

    // ---- Compute authoritative values ----
    type Calc = { lineId: string; productId: string; productName: string; sku: string; qty: number; unitPrice: number; lineTotal: number; costPrice: number; taxAmount: number };
    const lines: Calc[] = [];
    let subtotal = 0, taxTotal = 0, costTotal = 0;

    for (const l of input.lines) {
      const tl = lineMap.get(l.tripLineId);
      if (!tl) throw new ApiError(400, 'LINE_INVALID', 'One of the items does not belong to this trip.');
      const remaining = tl.qtyLoaded - tl.qtySold;
      if (l.qty > remaining) {
        throw new ApiError(400, 'INSUFFICIENT_TRIP_STOCK', `Only ${remaining} × ${tl.product.name} left on this trip.`);
      }
      const unitPrice = l.unitPrice ?? tl.unitPrice;
      const lineTotal = unitPrice * l.qty;
      const rateBp = tl.product.taxCategory?.rateBp ?? 0;
      lines.push({
        lineId: tl.id, productId: tl.productId, productName: tl.product.name, sku: tl.product.sku,
        qty: l.qty, unitPrice, lineTotal, costPrice: tl.costPrice,
        taxAmount: taxPortionInclusive(lineTotal, rateBp),
      });
      subtotal += lineTotal;
      costTotal += tl.costPrice * l.qty;
    }

    const total = subtotal;
    const methodTotal = input.payment.amount;
    // Cash over-tender returns change; short amounts are a deliberate field
    // reality check (e.g. rounding in the customer's favour is NOT allowed to
    // silently eat money — the till must record exactly what was received).
    if (input.payment.method === 'CASH' && methodTotal < total) {
      throw new ApiError(400, 'PAYMENT_SHORT', `Cash received (${methodTotal}) is less than the total (${total}).`);
    }
    if (input.payment.method !== 'CASH' && methodTotal !== total) {
      throw new ApiError(400, 'PAYMENT_MISMATCH', `Digital payments must exactly match the total (${total}).`);
    }
    const changeDue = Math.max(0, methodTotal - total);

    const org = await tx.organization.findUnique({ where: { id: orgId } });
    if (!org) throw new ApiError(500, 'NO_ORG', 'Organization not found.');

    // ---- Note carries the field context for Sales History ----
    const noteBits = [input.customerName, input.customerPhone, input.location, input.note].filter(Boolean).join(' · ');

    // NOTE: key must be lowercase 'sale' — the SAME counter the POS checkout
    // uses (Counter keys are case-sensitive; a different key would restart
    // numbering at RCP-000001 and collide with existing sale codes).
    const saleCode = await nextCode(tx, orgId, 'sale', 'RCP');
    const sale = await tx.sale.create({
      data: {
        orgId,
        branchId: trip.branchId,
        userId: ctx.user.id,
        code: saleCode,
        channel: 'OUTREACH',
        status: 'COMPLETED',
        subtotal,
        discountTotal: 0,
        taxTotal,
        total,
        paidTotal: total,
        changeDue,
        costTotal,
        note: noteBits || null,
        clientRef: input.clientRef ?? null,
        source: 'ONLINE',
        outreachTripId: trip.id,
        lines: {
          create: lines.map((l) => ({
            productId: l.productId,
            productName: l.productName,
            sku: l.sku,
            qty: l.qty,
            unitPrice: l.unitPrice,
            lineTotal: l.lineTotal,
            costPrice: l.costPrice,
            taxAmount: l.taxAmount,
          })),
        },
        payments: {
          create: {
            method: input.payment.method,
            amount: total,
            tendered: input.payment.method === 'CASH' ? methodTotal : null,
            reference: input.payment.reference ?? null,
            recordedBy: ctx.user.id,
          },
        },
      },
      include: { lines: true, payments: true },
    });

    // ---- Journals (same double-entry as POS sales) ----
    await postSaleJournal(tx, {
      orgId, saleId: sale.id, saleCode, userId: ctx.user.id,
      payments: [{ method: input.payment.method, amount: total }],
      total, taxTotal, costTotal,
    });

    // ---- Trip bookkeeping ----
    for (const l of lines) {
      await tx.outreachTripLine.update({
        where: { id: l.lineId },
        data: { qtySold: { increment: l.qty } },
      });
    }
    await tx.outreachTrip.update({
      where: { id: trip.id },
      data: {
        salesCount: { increment: 1 },
        salesTotal: { increment: total },
        ...(input.payment.method === 'CASH' ? { cashCollected: { increment: total } } : {}),
        ...(input.payment.method === 'MOMO' ? { momoCollected: { increment: total } } : {}),
        ...(input.payment.method === 'BANK' ? { bankCollected: { increment: total } } : {}),
        ...(input.payment.method === 'CARD' ? { cardCollected: { increment: total } } : {}),
      },
    });

    return { code: sale.code, total, changeDue };
  });

  await audit({
    orgId, userId: ctx.user.id, action: 'OUTREACH_FIELD_SALE',
    entityType: 'Sale', entityId: ctx.params.id,
    meta: { code: result.code, total: result.total, method: input.payment.method },
  });

  return result;
});
