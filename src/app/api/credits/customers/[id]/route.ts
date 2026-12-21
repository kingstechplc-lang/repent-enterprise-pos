// Repent Enterprise — ONE credit customer's ledger + the admin-only credit
// account settings (Task 61). Developed and Powered by KINGSTECH PLC.
//
// GET  — the full Purchase-Credits view: limit/available/overdue, aging
//        buckets, open invoices (with their origin — POS sale code or
//        wholesale order code), repayment history, and the per-sale credit
//        approval audit trail (who approved, when, how much, due date).
// PATCH — the CREDIT ACCOUNT ITSELF: only an admin with the credit permission
//        (wholesale.credit.manage) may set a customer's limit and terms —
//        "only admin can give approval on credits". Limit 0 = credit closed.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { customerCreditLedger } from '@/lib/credit';

const patchSchema = z.object({
  creditLimit: z.number().int().min(0).max(1_000_000_000),
  creditTermsDays: z.number().int().min(0).max(120),
  note: z.string().trim().max(300).nullish(),
});

export const GET = route({ permission: 'customers.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const ledger = await customerCreditLedger(orgId, ctx.params.id);
  return { ...ledger, now: new Date().toISOString() };
});

export const PATCH = route({ permission: 'wholesale.credit.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const input = validate(patchSchema, ctx.body);
  const customerId = ctx.params.id;

  const customer = await db.customer.findFirst({ where: { id: customerId, orgId } });
  if (!customer) throw new ApiError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');

  const changed: string[] = [];
  if (input.creditLimit !== customer.creditLimit) changed.push('creditLimit');
  if (input.creditTermsDays !== customer.creditTermsDays) changed.push('creditTermsDays');

  await db.customer.update({
    where: { id: customerId },
    data: { creditLimit: input.creditLimit, creditTermsDays: input.creditTermsDays },
  });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'credit.account.update',
    entityType: 'Customer',
    entityId: customerId,
    meta: {
      code: customer.code,
      creditLimit: { old: customer.creditLimit, new: input.creditLimit },
      creditTermsDays: { old: customer.creditTermsDays, new: input.creditTermsDays },
      note: input.note ?? undefined,
    },
  });

  const ledger = await customerCreditLedger(orgId, customerId);
  return {
    ok: true,
    message:
      input.creditLimit === 0
        ? `${customer.name}'s credit account is closed — the till can no longer sell to them on credit.`
        : `${customer.name}'s credit account is set: limit GH₵ ${(input.creditLimit / 100).toFixed(2)}, ${input.creditTermsDays > 0 ? input.creditTermsDays : 30}-day terms.`,
    changed,
    ledger: { ...ledger, now: new Date().toISOString() },
  };
});
