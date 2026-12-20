// Repent Enterprise — PUBLIC review submission API (e-commerce Stage 7).
// Developed and Powered by KINGSTECH PLC.
//
// POST /api/public/shop/reviews — a signed-in storefront customer submits a
// product review from the PDP. Session REQUIRED (guests cannot rate); the
// reviews master switch must be ON (admin, Online Shop → Reviews); submissions
// land PENDING for moderation and never render until approved. One review per
// product per account. Rate-limited by the DB-backed ledger (10 / 10 min).
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { route, validate, ApiError } from '@/lib/api';
import { publicClientIp } from '@/lib/rate-limit';
import { getShopConfig, resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { enforcePublicAction } from '@/lib/ecommerce/public-limit';
import { shopCustomerFromRequest } from '@/lib/ecommerce/customers';
import { submitProductReview } from '@/lib/ecommerce/reviews';

const bodySchema = z.object({
  slug: z.string().trim().min(1).max(140),
  rating: z.coerce.number().int().min(1).max(5),
  title: z.string().trim().max(160).optional().nullable(),
  body: z.string().trim().min(1).max(2200),
});

export const POST = route({ public: true }, async (ctx) => {
  const req = ctx.req as NextRequest;
  const input = validate(bodySchema, ctx.body);

  const org = await resolvePublicOrg();
  if (!org) throw new ApiError(404, 'SHOP_NOT_FOUND', 'No shop is available.');
  const config = await getShopConfig(org.id);
  if (!config.enabled || !config.reviewsEnabled) {
    throw new ApiError(403, 'REVIEWS_DISABLED', 'Reviews are currently switched off for this shop.');
  }

  await enforcePublicAction('public.shop.review', publicClientIp(req));

  const customer = await shopCustomerFromRequest(req, org.id);
  if (!customer) {
    throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in to review this product.');
  }

  const result = await submitProductReview(org.id, customer, {
    slug: input.slug,
    rating: input.rating,
    title: input.title ?? null,
    body: input.body,
  });

  return NextResponse.json({
    ok: true,
    data: {
      ...result,
      status: 'PENDING',
      message: 'Thank you — your review was received and will appear once our team approves it.',
    },
  });
});
