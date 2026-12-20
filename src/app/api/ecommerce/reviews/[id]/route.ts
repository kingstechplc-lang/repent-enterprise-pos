// Repent Enterprise — admin REVIEW item API (e-commerce Stage 7).
// Developed and Powered by KINGSTECH PLC.
//
// PATCH  (ecommerce.catalog.manage) — approve or reject a review. Only
//         APPROVED reviews render on the product page; REJECTED reviews stay
//         in the list for the record (and can be re-moderated).
// DELETE (ecommerce.catalog.manage) — remove the review entirely (spam).
// Both are audit-logged (ecommerce.review.moderated / .deleted).
import { z } from 'zod';
import { db } from '@/lib/db';
import { route, validate, ApiError, audit } from '@/lib/api';
import { moderateProductReview, deleteProductReview } from '@/lib/ecommerce/reviews';

const patchSchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED']),
});

export const PATCH = route({ permission: 'ecommerce.catalog.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id ?? '';
  const data = validate(patchSchema, ctx.body);
  await moderateProductReview(orgId, ctx.user.id, id, data.status);
  const review = await db.productReview.findFirst({
    where: { id, orgId },
    select: { id: true, status: true, rating: true, title: true, body: true, verifiedPurchase: true, createdAt: true, authorName: true },
  });
  if (!review) throw new ApiError(404, 'REVIEW_NOT_FOUND', 'That review was not found.');
  return review;
});

export const DELETE = route({ permission: 'ecommerce.catalog.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id ?? '';
  await deleteProductReview(orgId, ctx.user.id, id);
  return { deleted: true };
});
