// Repent Enterprise — PUBLIC saved-address API (e-commerce Stage 4, session).
// Developed and Powered by KINGSTECH PLC.
//
// Saved delivery addresses for signed-in customers — one form-friendly endpoint
// with explicit actions (mirrors the cart API discipline):
//   action=add     { label?, recipientName, phone, address, isDefault? } (max 5)
//   action=remove  { addressId } — ownership-checked; placed orders keep their
//                   copied address text (history never rewrites)
//   action=default { addressId } — exactly one default at a time
// JSON → { addresses }; form → 303 PRG back to /shop/account with ?saved=address
// or an honest ?err= banner.
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { route, validate, ApiError } from '@/lib/api';
import { resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { isFormRequest, readFormOrJson, formFlag, shopRedirect } from '@/lib/ecommerce/public-form';
import {
  addShopCustomerAddress,
  listShopCustomerAddresses,
  removeShopCustomerAddress,
  setDefaultShopCustomerAddress,
  shopCustomerFromRequest,
} from '@/lib/ecommerce/customers';

const bodySchema = z.object({
  action: z.enum(['add', 'remove', 'default']),
  label: z.string().trim().max(60).optional().nullable(),
  recipientName: z.string().trim().max(160).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  address: z.string().trim().max(600).optional().nullable(),
  isDefault: z.string().optional().nullable(),
  addressId: z.string().trim().max(60).optional().nullable(),
});

export const POST = route({ public: true }, async (ctx) => {
  const req = ctx.req as NextRequest;
  const isForm = isFormRequest(req);
  const raw = await readFormOrJson(req, ctx.body as Record<string, unknown> | undefined);
  const input = validate(bodySchema, raw);

  const org = await resolvePublicOrg();
  if (!org) throw new ApiError(404, 'SHOP_NOT_FOUND', 'No shop is available.');

  const customer = await shopCustomerFromRequest(req, org.id);
  if (!customer) {
    if (isForm) return shopRedirect(req, '/shop/login', { next: 'account' });
    throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in to manage your account.');
  }

  try {
    if (input.action === 'add') {
      await addShopCustomerAddress(org.id, customer.id, {
        label: input.label ?? '',
        recipientName: input.recipientName ?? customer.name,
        phone: input.phone ?? customer.phone ?? '',
        address: input.address ?? '',
        isDefault: formFlag(input.isDefault ?? undefined),
      });
    } else if (input.action === 'remove') {
      if (!input.addressId) throw new ApiError(400, 'VALIDATION_ERROR', 'Choose the address to remove.');
      await removeShopCustomerAddress(org.id, customer.id, input.addressId);
    } else {
      if (!input.addressId) throw new ApiError(400, 'VALIDATION_ERROR', 'Choose the address to make default.');
      await setDefaultShopCustomerAddress(org.id, customer.id, input.addressId);
    }

    const addresses = await listShopCustomerAddresses(org.id, customer.id);
    if (isForm) return shopRedirect(req, '/shop/account', { saved: 'address' });
    return NextResponse.json({ ok: true, data: { addresses } });
  } catch (err) {
    if (err instanceof ApiError && isForm) {
      return shopRedirect(req, '/shop/account', { err: err.message });
    }
    throw err;
  }
});
