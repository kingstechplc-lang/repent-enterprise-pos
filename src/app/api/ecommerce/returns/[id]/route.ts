// Repent Enterprise — admin RETURN REQUEST item API (e-commerce Stage 7).
// Developed and Powered by KINGSTECH PLC.
//
// PATCH (ecommerce.orders.manage) — resolve or reject an OPEN request with
//   the note the customer will see on their order page. Audit actions:
//   ecommerce.return.resolved / .rejected. The goods themselves are handled
//   through the existing POS Returns flow; Paystack refunds stay
//   provider-level — this endpoint only records the decision.
import { z } from 'zod';
import { route, validate } from '@/lib/api';
import { resolveReturnRequest } from '@/lib/ecommerce/returns';

const patchSchema = z.object({
  status: z.enum(['RESOLVED', 'REJECTED']),
  staffNote: z.string().trim().min(3).max(400),
});

export const PATCH = route({ permission: 'ecommerce.orders.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id ?? '';
  const data = validate(patchSchema, ctx.body);
  await resolveReturnRequest(orgId, ctx.user.id, id, data.status, data.staffNote);
  return { id, status: data.status, staffNote: data.staffNote };
});
