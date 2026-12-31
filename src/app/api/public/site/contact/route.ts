// Repent Enterprise — PUBLIC website contact-form API (Task 83).
// Developed and Powered by KINGTECH PLC.
//
// POST /api/public/site/contact — any visitor sends the marketing site's
// contact form. The submission lands in Website & Content → Inbox for the
// owner (name/email/phone/subject/message — only what the visitor typed; no
// session, no tracking). Guarded by the DB-backed per-IP budget
// (public.site.contact: 5 / 10 min) plus a hidden honeypot field: bots that
// fill it get the SAME success envelope (they learn nothing), and no row is
// written.
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { route, validate, ApiError } from '@/lib/api';
import { publicClientIp } from '@/lib/rate-limit';
import { enforcePublicAction } from '@/lib/ecommerce/public-limit';
import { resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { createSiteMessage } from '@/lib/site/content';

const bodySchema = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.string().trim().max(254).optional().default(''),
  phone: z.string().trim().max(40).optional().default(''),
  subject: z.string().trim().max(200).optional().default(''),
  message: z.string().trim().min(10).max(4000),
  website: z.string().max(200).optional().default(''), // honeypot — humans never see it
});

export const POST = route({ public: true }, async (ctx) => {
  const req = ctx.req as NextRequest;
  const input = validate(bodySchema, ctx.body);

  // Honeypot: silently accept and never store. The envelope must be
  // indistinguishable from a real save so bots cannot probe the field.
  if (input.website !== '') {
    return NextResponse.json({
      ok: true,
      data: {
        message: 'Thank you — your message was received. Our team will be in touch shortly.',
      },
    });
  }

  const org = await resolvePublicOrg();
  if (!org) throw new ApiError(404, 'SITE_NOT_FOUND', 'No website is available for this business.');

  await enforcePublicAction('public.site.contact', publicClientIp(req));

  const message = await createSiteMessage(org.id, input);

  return NextResponse.json({
    ok: true,
    data: {
      id: message.id,
      message: 'Thank you — your message was received. Our team will be in touch shortly.',
    },
  });
});
