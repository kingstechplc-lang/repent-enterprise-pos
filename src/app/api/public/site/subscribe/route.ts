// Repent Enterprise — PUBLIC website newsletter subscribe API (Task 83).
// Developed and Powered by KINGTECH PLC.
//
// POST /api/public/site/subscribe — the marketing site's newsletter form.
// Upserts the subscriber (re-subscribing an opted-out address is an explicit
// new consent — the row is re-armed). DB-backed per-IP budget
// (public.site.subscribe: 12 / 10 min). Honest answers: "active" means the
// address was already subscribed — never a duplicate row.
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { route, validate, ApiError } from '@/lib/api';
import { publicClientIp } from '@/lib/rate-limit';
import { enforcePublicAction } from '@/lib/ecommerce/public-limit';
import { resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { subscribeSiteEmail } from '@/lib/site/content';

const bodySchema = z.object({
  email: z.string().trim().min(3).max(254),
  name: z.string().trim().max(80).optional().default(''),
  source: z.string().trim().max(40).optional().default('site'),
});

export const POST = route({ public: true }, async (ctx) => {
  const req = ctx.req as NextRequest;
  const input = validate(bodySchema, ctx.body);

  const org = await resolvePublicOrg();
  if (!org) throw new ApiError(404, 'SITE_NOT_FOUND', 'No website is available for this business.');

  await enforcePublicAction('public.site.subscribe', publicClientIp(req));

  const { outcome } = await subscribeSiteEmail(org.id, input.email, input.name, input.source);

  const message =
    outcome === 'subscribed'
      ? 'You are on the list — welcome aboard!'
      : outcome === 'resubscribed'
        ? 'Welcome back — your subscription is active again.'
        : 'You are already subscribed — thank you for being with us!';

  return NextResponse.json({ ok: true, data: { outcome, message } });
});
