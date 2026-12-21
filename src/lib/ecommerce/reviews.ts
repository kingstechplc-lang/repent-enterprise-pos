// Repent Enterprise — product reviews with moderation (e-commerce Stage 7).
// Developed and Powered by KINGSTECH PLC.
//
// The roadmap's "reviews (if enabled)" — an admin master switch (ShopConfig
// 'ecommerce' Setting → reviewsEnabled, OFF by default) arms the whole
// feature: the PDP review section + form appear only when it is ON.
//
// HONEST DESIGN:
//   - Only SIGNED-IN storefront accounts can submit (session = identity; a
//     guest cannot rate a product anonymously).
//   - One review per product per account (@@unique backs the code check).
//   - Submissions land PENDING; only APPROVED reviews ever render publicly.
//   - verifiedPurchase is computed ONCE at submission (a COMPLETED order of
//     this customer containing the product) and snapshotted on the row.
//   - Staff see the moderation queue; approve/reject/delete are audited.
import { db } from '@/lib/db';
import { notifyReviewDecision } from '@/lib/ecommerce/customer-notifications';
import { ApiError, audit } from '@/lib/api';
import { getShopConfig } from '@/lib/ecommerce/catalog';
import { notify } from '@/lib/notifications';

export const REVIEW_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export type PublicReview = {
  id: string;
  authorName: string;
  rating: number;
  title: string | null;
  body: string;
  verifiedPurchase: boolean;
  createdAt: Date;
};

export type PublicReviewsSummary = {
  items: PublicReview[];
  count: number;
  average: number | null; // null when no approved reviews exist
};

/** APPROVED reviews for one product — the only set the PDP ever renders. */
export async function listApprovedProductReviews(orgId: string, productId: string): Promise<PublicReviewsSummary> {
  const rows = await db.productReview.findMany({
    where: { orgId, productId, status: 'APPROVED' },
    orderBy: [{ createdAt: 'desc' }],
    take: 50,
    select: { id: true, authorName: true, rating: true, title: true, body: true, verifiedPurchase: true, createdAt: true },
  });
  const count = await db.productReview.count({ where: { orgId, productId, status: 'APPROVED' } });
  const average = rows.length > 0 ? rows.reduce((n, r) => n + r.rating, 0) / rows.length : null;
  return {
    items: rows.map((r) => ({ ...r, createdAt: new Date(r.createdAt) })),
    count,
    average,
  };
}

/**
 * The PDP's reviews payload by SLUG (the public projection never exposes
 * product ids). Resolves the published product first; also reports whether
 * THIS customer has already reviewed (the form then renders a thank-you
 * note instead of surfacing an API 409). Null = unknown product.
 */
export async function productReviewsForSlug(
  orgId: string,
  slug: string,
  opts: { customerId?: string | null } = {}
): Promise<{ summary: PublicReviewsSummary; hasReviewed: boolean } | null> {
  const row = await db.ecommerceProductSettings.findFirst({
    where: { orgId, slug, published: true, product: { isActive: true } },
    select: { productId: true },
  });
  if (!row) return null;
  const summary = await listApprovedProductReviews(orgId, row.productId);
  let hasReviewed = false;
  if (opts.customerId) {
    hasReviewed = (await db.productReview.findFirst({
      where: { orgId, productId: row.productId, customerId: opts.customerId },
      select: { id: true },
    })) !== null;
  }
  return { summary, hasReviewed };
}

/** True when the storefront account has a COMPLETED order containing the product. */
async function hasVerifiedPurchase(orgId: string, customerId: string, productId: string): Promise<boolean> {
  const order = await db.shopOrder.findFirst({
    where: { orgId, customerId, status: 'COMPLETED', items: { some: { productId } } },
    select: { id: true },
  });
  return order !== null;
}

export type SubmitReviewInput = {
  slug: string;
  rating: number;
  title: string | null;
  body: string;
};

/**
 * Submit a review from the PDP (public endpoint, session-required at the
 * route). Creates it PENDING; notifies staff (never-throw); returns the
 * honest outcome for the customer's confirmation copy.
 */
export async function submitProductReview(
  orgId: string,
  customer: { id: string; name: string; email: string },
  input: SubmitReviewInput
): Promise<{ id: string; productName: string; verifiedPurchase: boolean }> {
  const config = await getShopConfig(orgId);
  if (!config.reviewsEnabled) {
    throw new ApiError(403, 'REVIEWS_DISABLED', 'Reviews are currently switched off for this shop.');
  }

  const rating = Math.round(Number(input.rating));
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Please choose a star rating from 1 to 5.');
  }
  const body = input.body.trim();
  if (body.length < 5 || body.length > 2000) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Please write your review (5–2000 characters).');
  }
  const title = input.title?.trim() ? input.title.trim().slice(0, 120) : null;
  const name = customer.name.trim().slice(0, 80) || customer.email.split('@')[0].slice(0, 80);

  // Only a live, published product can be reviewed — resolved through the
  // same public visibility rule the PDP uses (no review oracle for hidden
  // products), keeping the internal productId server-side.
  const slug = input.slug.trim();
  const productRow = await db.ecommerceProductSettings.findFirst({
    where: { orgId, slug, published: true, product: { isActive: true } },
    select: { productId: true, product: { select: { name: true } } },
  });
  if (!productRow) {
    throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'That product was not found.');
  }
  const productId = productRow.productId;
  const productName = productRow.product.name;

  const existing = await db.productReview.findFirst({
    where: { orgId, productId, customerId: customer.id },
    select: { id: true },
  });
  if (existing) {
    throw new ApiError(409, 'REVIEW_ALREADY_EXISTS', 'You have already reviewed this product — thank you!');
  }

  const verifiedPurchase = await hasVerifiedPurchase(orgId, customer.id, productId);
  const created = await db.productReview.create({
    data: {
      orgId,
      productId,
      customerId: customer.id,
      authorName: name,
      rating,
      title,
      body,
      status: 'PENDING',
      verifiedPurchase,
    },
    select: { id: true },
  });

  await audit({
    orgId,
    action: 'ecommerce.review.submitted',
    entityType: 'ProductReview',
    entityId: created.id,
    meta: { product: productName, rating, verifiedPurchase, author: name },
  });

  // Best-effort staff alert — moderation queues work when someone notices.
  await notify({
    orgId,
    event: 'REVIEW_SUBMITTED',
    title: `New review awaiting approval — ${productName}`,
    body: `${name} rated ${productName} ${rating}/5${verifiedPurchase ? ' (verified purchase)' : ''}. Approve or reject it in Online Shop → Reviews.`,
    link: '#ecommerce',
  }).catch(() => null);

  return { id: created.id, productName, verifiedPurchase };
}

// ---------------------------------------------------------------------------
// Admin (moderation)
// ---------------------------------------------------------------------------

export type AdminReviewRow = {
  id: string;
  productName: string;
  productSlug: string | null;
  authorName: string;
  rating: number;
  title: string | null;
  body: string;
  status: ReviewStatus;
  verifiedPurchase: boolean;
  createdAt: Date;
};

export async function listAdminReviews(
  orgId: string,
  opts: { status?: string; page: number; pageSize: number }
): Promise<{ items: AdminReviewRow[]; total: number; page: number; pageSize: number }> {
  const take = Math.min(100, Math.max(1, opts.pageSize));
  const page = Math.max(1, opts.page);
  const where = {
    orgId,
    ...(opts.status && REVIEW_STATUSES.includes(opts.status as ReviewStatus) ? { status: opts.status } : {}),
  };
  const [rows, total] = await Promise.all([
    db.productReview.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take,
      skip: (page - 1) * take,
      select: {
        id: true, rating: true, title: true, body: true, status: true, verifiedPurchase: true,
        createdAt: true, authorName: true,
        product: { select: { name: true, ecommerceSettings: { select: { slug: true } } } },
      },
    }),
    db.productReview.count({ where }),
  ]);
  return {
    items: rows.map((r) => ({
      id: r.id,
      productName: r.product.name,
      productSlug: r.product.ecommerceSettings?.slug ?? null,
      authorName: r.authorName,
      rating: r.rating,
      title: r.title,
      body: r.body,
      status: r.status as ReviewStatus,
      verifiedPurchase: r.verifiedPurchase,
      createdAt: new Date(r.createdAt),
    })),
    total,
    page,
    pageSize: take,
  };
}

/** Approve / reject a review (PENDING → APPROVED|REJECTED, or re-moderate). */
export async function moderateProductReview(
  orgId: string,
  userId: string | null,
  id: string,
  toStatusRaw: string
): Promise<void> {
  if (toStatusRaw !== 'APPROVED' && toStatusRaw !== 'REJECTED') {
    throw new ApiError(400, 'INVALID_STATUS', 'A review can only be approved or rejected.');
  }
  const review = await db.productReview.findFirst({
    where: { id, orgId },
    select: {
      id: true, status: true, rating: true, authorName: true, customerId: true,
      product: { select: { name: true, ecommerceSettings: { select: { slug: true } } } },
    },
  });
  if (!review) throw new ApiError(404, 'REVIEW_NOT_FOUND', 'That review was not found.');
  if (review.status === toStatusRaw) {
    throw new ApiError(400, 'NO_CHANGE', `The review is already ${toStatusRaw.toLowerCase()}.`);
  }
  await db.productReview.update({ where: { id }, data: { status: toStatusRaw } });
  await audit({
    orgId,
    userId: userId ?? undefined,
    action: 'ecommerce.review.moderated',
    entityType: 'ProductReview',
    entityId: id,
    meta: { product: review.product.name, author: review.authorName, rating: review.rating, to: toStatusRaw },
  });
  // Task 60 — the author learns their review went live (or did not) in their
  // own bell, linked straight to the product page.
  await notifyReviewDecision(
    orgId,
    review.customerId,
    review.product.name,
    review.product.ecommerceSettings?.slug ?? null,
    toStatusRaw
  );
}

export async function deleteProductReview(orgId: string, userId: string | null, id: string): Promise<void> {
  const review = await db.productReview.findFirst({
    where: { id, orgId },
    select: { id: true, authorName: true, status: true, product: { select: { name: true } } },
  });
  if (!review) throw new ApiError(404, 'REVIEW_NOT_FOUND', 'That review was not found.');
  await db.productReview.delete({ where: { id } });
  await audit({
    orgId,
    userId: userId ?? undefined,
    action: 'ecommerce.review.deleted',
    entityType: 'ProductReview',
    entityId: id,
    meta: { product: review.product.name, author: review.authorName, status: review.status },
  });
}
