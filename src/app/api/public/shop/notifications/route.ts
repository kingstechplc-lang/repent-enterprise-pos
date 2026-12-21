// Repent Enterprise — PUBLIC storefront notifications API (Task 60): the
// customer's own in-app bell data. Developed and Powered by KINGSTECH PLC.
//
//   - GET  — newest-first page + the unread count (session-scoped: the
//            cookie's customer ONLY; org re-checked on every read).
//   - POST — mark read, per-id or all-at-once (PRG for JS-off forms).
// No delete: history is the customer's own order/return/review trail.
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { route, validate, ApiError } from '@/lib/api';
import { resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { isFormRequest, readFormOrJson, shopRedirect } from '@/lib/ecommerce/public-form';
import { shopCustomerFromRequest } from '@/lib/ecommerce/customers';
import {
  listShopCustomerNotifications,
  markShopNotificationsRead,
  SHOP_NOTIFICATION_PAGE_SIZE,
} from '@/lib/ecommerce/customer-notifications';

export const dynamic = 'force-dynamic';

const jsonOk = (data: unknown) => NextResponse.json({ ok: true, data });

async function requireCustomer(req: NextRequest) {
  const org = await resolvePublicOrg();
  if (!org) throw new ApiError(404, 'SHOP_NOT_FOUND', 'No shop is available.');
  const customer = await shopCustomerFromRequest(req, org.id);
  if (!customer) throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in to see your notifications.');
  return { org, customer };
}

export const GET = route({ public: true }, async (ctx) => {
  const req = ctx.req as NextRequest;
  const { org, customer } = await requireCustomer(req);
  const sp = req.nextUrl.searchParams;
  const page = Math.max(1, Math.floor(Number(sp.get('page') ?? '1')) || 1);
  const pageSize = Math.min(50, Math.max(1, Math.floor(Number(sp.get('pageSize') ?? String(SHOP_NOTIFICATION_PAGE_SIZE))) || SHOP_NOTIFICATION_PAGE_SIZE));

  const { items, total, unreadCount } = await listShopCustomerNotifications(org.id, customer.id, page, pageSize);
  return jsonOk({
    items: items.map((n) => ({
      id: n.id,
      event: n.event,
      type: n.type,
      title: n.title,
      body: n.body,
      link: n.link,
      isRead: n.isRead,
      createdAt: n.createdAt.toISOString(),
    })),
    total,
    unreadCount,
    page,
    pageSize,
  });
});

// readFormOrJson flattens both the form and the JSON body to string values,
// so ids arrive as an array (raw JSON path) or a comma-separated string and
// flags arrive as 'true'/'1' — both shapes are normalized here.
const markSchema = z
  .object({
    action: z.literal('read'),
    ids: z.union([z.array(z.string().max(64)).max(200), z.string().max(2000)]).optional(),
    all: z.union([z.boolean(), z.string()]).optional(),
  })
  .refine((d) => d.all === true || d.all === 'true' || d.all === '1' || (Array.isArray(d.ids) ? d.ids.length > 0 : Boolean(d.ids)), {
    message: 'Provide notification ids or all=true.',
  });

export const POST = route({ public: true }, async (ctx) => {
  const req = ctx.req as NextRequest;
  const isForm = isFormRequest(req);
  const raw = await readFormOrJson(req, ctx.body as Record<string, unknown> | undefined);
  const input = validate(markSchema, raw);
  const { org, customer } = await requireCustomer(req);

  const ids = Array.isArray(input.ids)
    ? input.ids
    : typeof input.ids === 'string'
      ? input.ids.split(',').map((v) => v.trim()).filter(Boolean).slice(0, 200)
      : [];
  const all = input.all === true || input.all === 'true' || input.all === '1';

  const updated = await markShopNotificationsRead(org.id, customer.id, {
    ...(ids.length > 0 ? { ids } : {}),
    ...(all ? { all: true } : {}),
  });

  if (isForm) return shopRedirect(req, '/shop/notifications', { saved: 'read' });
  return jsonOk({ updated });
});
