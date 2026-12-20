// Repent Enterprise — admin REVIEWS API (e-commerce Stage 7).
// Developed and Powered by KINGSTECH PLC.
//
// GET (ecommerce.catalog.view) /api/ecommerce/reviews?status=PENDING&page=1
//   — the moderation queue (status filter optional; PENDING|APPROVED|REJECTED).
// Moderation actions live at /api/ecommerce/reviews/[id] (catalog.manage).
import { z } from 'zod';
import { route, validate } from '@/lib/api';
import { listAdminReviews } from '@/lib/ecommerce/reviews';

const querySchema = z.object({
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
});

export const GET = route({ permission: 'ecommerce.catalog.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const input = validate(querySchema, Object.fromEntries(ctx.searchParams.entries()));
  return listAdminReviews(orgId, { status: input.status, page: input.page ?? 1, pageSize: 20 });
});
