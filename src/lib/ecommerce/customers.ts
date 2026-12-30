// Repent Enterprise — storefront customer accounts (e-commerce Stage 4).
// Developed and Powered by KINGSTECH PLC.
//
// ORG-SCOPED, POS-SEPARATE accounts for the public storefront:
//   - Identity: email (lowercased, unique per org) + password (the same scrypt
//     KDF as staff accounts — hashPassword/verifyPassword from src/lib/auth.ts;
//     a shop account NEVER grants POS access: separate table, separate cookie
//     `shop_session`, separate session store).
//   - Sessions: opaque 32-byte tokens stored ONLY as sha256 hashes (like the
//     staff Session model), 30 days, httpOnly cookie, revocable server-side.
//     Every read re-checks the customer's org — a cookie minted on another
//     shop is worthless here.
//   - Guest-order claiming: registering (or logging in) links past guest
//     orders placed with the same email — the customer's history is whole.
//   - Password recovery: single-use sha256-hashed tokens, 30-minute expiry,
//     emailed ONLY when SMTP is configured (honest NOT_CONFIGURED otherwise —
//     never pretend a reset email was sent). Completing a reset revokes every
//     session. Failed logins are counted per (org,email) in the PublicAction
//     ledger under a HASHED key (no personal data in the infra table) and lock
//     the account for 15 minutes after 5 failures — the staff login policy.
//   - Addresses: up to 5 saved delivery addresses; the TEXT is copied onto
//     orders at placement, so editing/removing a saved address never rewrites
//     placed orders.
import { randomBytes, createHash } from 'crypto';
import { cookies } from 'next/headers';
import type { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { ApiError, audit } from '@/lib/api';
import { hashPassword, verifyPassword } from '@/lib/auth';
import { sendEmail, smtpConfigured } from '@/lib/email';
import { countLoginFailures, loginFailKey, LOGINFAIL_MAX, recordLoginFailure } from '@/lib/ecommerce/public-limit';
// Task 61 — customer self-cancellation reuses the staff cancel pipeline
// (release + parcel void + lifecycle SMS/bell). No circular import: orders.ts
// never imports customers.ts.
import { releaseReservations } from '@/lib/ecommerce/orders';
import { voidParcelsForOrder } from '@/lib/ecommerce/parcels';
import { sendOrderSmsByOrderId } from '@/lib/ecommerce/order-sms';
import { notifyShopOrderCustomer } from '@/lib/ecommerce/customer-notifications';

export const SHOP_SESSION_COOKIE = 'shop_session';
const SESSION_DAYS = 30;
const RESET_TOKEN_MINUTES = 30;
export const MAX_ADDRESSES = 5;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^[0-9+()\s-]{7,20}$/; // the same honest shape Stage 3 checkout uses

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function shopSessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_DAYS * 24 * 3600,
  };
}

export function setShopSessionCookie(res: NextResponse, token: string) {
  res.cookies.set(SHOP_SESSION_COOKIE, token, shopSessionCookieOptions());
}

export function clearShopSessionCookie(res: NextResponse) {
  res.cookies.set(SHOP_SESSION_COOKIE, '', { ...shopSessionCookieOptions(), maxAge: 0 });
}

function tokenFromRequest(req: NextRequest): string | null {
  const v = req.cookies.get(SHOP_SESSION_COOKIE)?.value;
  return v && /^[a-f0-9]{64}$/.test(v) ? v : null;
}

async function tokenFromCookies(): Promise<string | null> {
  const store = await cookies();
  const v = store.get(SHOP_SESSION_COOKIE)?.value;
  return v && /^[a-f0-9]{64}$/.test(v) ? v : null;
}

/** The safe public projection of a storefront customer. NEVER the hash. */
export type PublicCustomer = {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  birthday?: Date | null; // Task 81 — optional; consent-gated birthday greeting
  createdAt: Date; // Task 61 — “member since” on the account page
};

async function customerByToken(orgId: string, token: string | null): Promise<PublicCustomer | null> {
  if (!token) return null;
  const session = await db.shopCustomerSession.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      revokedAt: true,
      expiresAt: true,
      customer: {
        select: { id: true, orgId: true, email: true, name: true, phone: true, birthday: true, isActive: true, createdAt: true },
      },
    },
  });
  if (!session || session.revokedAt || session.expiresAt < new Date()) return null;
  const c = session.customer;
  // Org scoping is absolute: a cookie minted on another shop is worthless.
  if (c.orgId !== orgId || !c.isActive) return null;
  return { id: c.id, email: c.email, name: c.name, phone: c.phone, createdAt: c.createdAt };
}

/** Session customer for route handlers (org-checked). */
export async function shopCustomerFromRequest(req: NextRequest, orgId: string): Promise<PublicCustomer | null> {
  return customerByToken(orgId, tokenFromRequest(req));
}

/** Session customer for server components (org-checked, read-only). */
export async function shopCustomerFromCookies(orgId: string): Promise<PublicCustomer | null> {
  return customerByToken(orgId, await tokenFromCookies());
}

async function mintSession(customerId: string, ip?: string, userAgent?: string): Promise<string> {
  const token = randomBytes(32).toString('hex');
  await db.shopCustomerSession.create({
    data: {
      tokenHash: hashToken(token),
      customerId,
      expiresAt: new Date(Date.now() + SESSION_DAYS * 24 * 3600 * 1000),
      ip,
      userAgent,
    },
  });
  return token;
}

export async function revokeShopSession(req: NextRequest): Promise<void> {
  const token = tokenFromRequest(req);
  if (!token) return;
  await db.shopCustomerSession.updateMany({
    where: { tokenHash: hashToken(token) },
    data: { revokedAt: new Date() },
  });
}

async function revokeAllSessions(customerId: string) {
  await db.shopCustomerSession.updateMany({
    where: { customerId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

// ---------------------------------------------------------------------------
// Validation (shapes mirror Stage 3 checkout + staff password policy)
// ---------------------------------------------------------------------------

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function validateEmail(raw: string): string {
  const email = normalizeEmail(raw);
  if (!EMAIL_RE.test(email) || email.length > 160) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Please provide a valid email address.');
  }
  return email;
}

export function validatePassword(raw: string): string {
  if (typeof raw !== 'string' || raw.length < 8 || raw.length > 128) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Passwords must be 8–128 characters.');
  }
  return raw;
}

export function validateName(raw: string): string {
  const name = raw.trim();
  if (name.length < 2 || name.length > 120) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Please provide your full name (2–120 characters).');
  }
  return name;
}

export function validatePhone(raw: string | null | undefined): string | null {
  if (!raw || raw.trim() === '') return null;
  const phone = raw.trim();
  if (!PHONE_RE.test(phone)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Please provide a valid phone number.');
  }
  return phone;
}

// ---------------------------------------------------------------------------
// Registration / login
// ---------------------------------------------------------------------------

/** Link past guest orders placed with this email to the account (full history). */
async function claimGuestOrders(orgId: string, email: string, customerId: string) {
  await db.shopOrder.updateMany({
    where: { orgId, customerEmail: email, customerId: null },
    data: { customerId },
  });
}

export async function registerShopCustomer(
  orgId: string,
  input: { name: string; email: string; phone: string | null; password: string; marketing?: boolean; birthday?: Date | null },
  ip?: string,
  userAgent?: string
): Promise<{ customer: PublicCustomer; token: string }> {
  const name = validateName(input.name);
  const email = validateEmail(input.email);
  const phone = validatePhone(input.phone);
  const password = validatePassword(input.password);

  const existing = await db.shopCustomer.findUnique({ where: { orgId_email: { orgId, email } }, select: { id: true } });
  if (existing) {
    throw new ApiError(409, 'EMAIL_TAKEN', 'An account with this email already exists on this shop. Try signing in instead.');
  }

  const created = await db.shopCustomer.create({
    data: { orgId, email, name, phone, passwordHash: hashPassword(password), birthday: input.birthday ?? null },
    select: { id: true, email: true, name: true, phone: true, birthday: true, createdAt: true },
  });

  // Stage 8 (audit §17.8): purpose-limited marketing consent — recorded even
  // when NOT granted (the explicit OFF is the evidence). Never pre-ticked in
  // the UI; the box is the only source of this flag.
  await db.shopCustomerConsent.create({
    data: {
      customerId: created.id,
      type: 'MARKETING',
      granted: input.marketing === true,
      source: 'registration',
      grantedAt: input.marketing === true ? new Date() : null,
    },
  });

  await claimGuestOrders(orgId, email, created.id);

  await audit({
    orgId,
    action: 'ecommerce.customer.registered',
    entityType: 'ShopCustomer',
    entityId: created.id,
    meta: { email },
  });

  const token = await mintSession(created.id, ip, userAgent);
  return {
    customer: { id: created.id, email: created.email, name: created.name, phone: created.phone, createdAt: created.createdAt },
    token,
  };
}

// Stage 8 (audit §17.8): the customer-initiated account-deletion path (right to
// erasure, Ghana DPA 2012 (843)). HARD-deletes the account row — sessions and
// saved addresses cascade away with it, and placed orders survive on their own
// immutable contact snapshots with customerId SetNull'd (transaction records
// are retained for accounting/VAT as the privacy notice states honestly).
// Marketing consent dies with the cascade. The audit trail keeps only the
// internal id (no PII in the deletion audit's meta).
export async function deleteShopCustomer(orgId: string, customerId: string): Promise<void> {
  const existing = await db.shopCustomer.findUnique({
    where: { id: customerId },
    select: { id: true, orgId: true },
  });
  if (!existing || existing.orgId !== orgId) {
    throw new ApiError(404, 'NOT_FOUND', 'Account not found.');
  }
  await db.shopCustomer.delete({ where: { id: customerId } });
  await audit({
    orgId,
    action: 'ecommerce.customer.deleted',
    entityType: 'ShopCustomer',
    entityId: customerId,
    meta: { reason: 'customer self-service deletion (privacy notice)' },
  });
}

export async function loginShopCustomer(
  orgId: string,
  rawEmail: string,
  password: string,
  ip?: string,
  userAgent?: string
): Promise<{ customer: PublicCustomer; token: string }> {
  const email = normalizeEmail(rawEmail);
  if (!email || typeof password !== 'string' || password === '') {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Please enter your email and password.');
  }

  // Per-account lockout (hashed key — no personal data in the ledger).
  const failKey = loginFailKey(orgId, email);
  if ((await countLoginFailures(failKey)) >= LOGINFAIL_MAX) {
    throw new ApiError(429, 'ACCOUNT_LOCKED', 'Too many failed sign-in attempts. Please wait a few minutes and try again.');
  }

  const customer = await db.shopCustomer.findUnique({
    where: { orgId_email: { orgId, email } },
    select: { id: true, email: true, name: true, phone: true, isActive: true, passwordHash: true, createdAt: true },
  });

  // Same message for unknown email and wrong password — no account oracle.
  if (!customer || !verifyPassword(password, customer.passwordHash)) {
    await recordLoginFailure(failKey);
    throw new ApiError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
  }
  if (!customer.isActive) {
    throw new ApiError(403, 'ACCOUNT_DISABLED', 'This account is disabled. Please contact the shop.');
  }

  await claimGuestOrders(orgId, email, customer.id);
  const token = await mintSession(customer.id, ip, userAgent);
  return { customer: { id: customer.id, email: customer.email, name: customer.name, phone: customer.phone, createdAt: customer.createdAt }, token };
}

// ---------------------------------------------------------------------------
// Password recovery — honest about SMTP (never pretend an email was sent)
// ---------------------------------------------------------------------------

export type RecoverResult = 'SENT' | 'NOT_CONFIGURED' | 'NO_ACCOUNT';

/**
 * Mints a single-use reset token and emails the link when SMTP is configured.
 * Returns the honest outcome — the ROUTE decides the response so it never
 * reveals whether the email belongs to an account (except SMTP state, which is
 * platform-level and the same for every visitor).
 */
export async function requestPasswordReset(
  orgId: string,
  rawEmail: string,
  resetLink: (token: string) => string
): Promise<RecoverResult> {
  const email = normalizeEmail(rawEmail);
  if (!email || !EMAIL_RE.test(email)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Please provide a valid email address.');
  }
  if (!smtpConfigured()) return 'NOT_CONFIGURED';

  const customer = await db.shopCustomer.findUnique({
    where: { orgId_email: { orgId, email } },
    select: { id: true, isActive: true },
  });
  if (!customer) return 'NO_ACCOUNT'; // same generic response as SENT — no enumeration

  const secret = randomBytes(32).toString('hex');
  await db.shopPasswordReset.create({
    data: {
      customerId: customer.id,
      tokenHash: hashToken(secret),
      expiresAt: new Date(Date.now() + RESET_TOKEN_MINUTES * 60_000),
    },
  });

  const result = await sendEmail({
    to: [email],
    subject: 'Reset your password',
    text: `Hello,\n\nWe received a request to reset the password for your account.\n\nOpen this link within ${RESET_TOKEN_MINUTES} minutes:\n\n${resetLink(secret)}\n\nIf you did not request this, you can ignore this email — your password will not change.`,
    html: `<p>Hello,</p><p>We received a request to reset the password for your account.</p><p>Open this link within ${RESET_TOKEN_MINUTES} minutes:</p><p><a href="${resetLink(secret)}">Reset my password</a></p><p style="font-size:12px;color:#64748b">${resetLink(secret)}</p><p>If you did not request this, you can ignore this email — your password will not change.</p>`,
  });

  // Never throw at the customer for an SMTP failure mid-flow — the token exists
  // and the honest outcome is recorded in the return value.
  return result.status === 'SENT' ? 'SENT' : 'NOT_CONFIGURED';
}

export async function resetShopCustomerPassword(
  orgId: string,
  secret: string,
  newPassword: string
): Promise<void> {
  const password = validatePassword(newPassword);
  if (!secret || !/^[a-f0-9]{64}$/.test(secret)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'This reset link is not valid.');
  }
  const reset = await db.shopPasswordReset.findUnique({
    where: { tokenHash: hashToken(secret) },
    select: { id: true, usedAt: true, expiresAt: true, customerId: true, customer: { select: { orgId: true } } },
  });
  if (!reset || reset.usedAt || reset.expiresAt < new Date() || reset.customer.orgId !== orgId) {
    throw new ApiError(400, 'RESET_INVALID', 'This reset link is invalid or has expired. Please request a new one.');
  }

  await db.$transaction([
    db.shopCustomer.update({ where: { id: reset.customerId }, data: { passwordHash: hashPassword(password) } }),
    db.shopPasswordReset.update({ where: { id: reset.id }, data: { usedAt: new Date() } }),
  ]);
  await revokeAllSessions(reset.customerId);

  await audit({
    orgId,
    action: 'ecommerce.customer.password_reset',
    entityType: 'ShopCustomer',
    entityId: reset.customerId,
  });
}

// ---------------------------------------------------------------------------
// Signed-in account management
// ---------------------------------------------------------------------------

export async function changeShopCustomerPassword(
  orgId: string,
  customerId: string,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const next = validatePassword(newPassword);
  const customer = await db.shopCustomer.findFirst({
    where: { id: customerId, orgId },
    select: { passwordHash: true },
  });
  if (!customer) throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in.');
  if (!verifyPassword(currentPassword, customer.passwordHash)) {
    throw new ApiError(400, 'WRONG_PASSWORD', 'Your current password is incorrect.');
  }
  await db.shopCustomer.update({ where: { id: customerId }, data: { passwordHash: hashPassword(next) } });
  await revokeAllSessions(customerId);
}

export async function updateShopCustomerProfile(
  orgId: string,
  customerId: string,
  input: { name: string; phone: string | null; birthday?: Date | null }
): Promise<PublicCustomer> {
  const name = validateName(input.name);
  const phone = validatePhone(input.phone);
  // Org scoping FIRST — never touch another tenant's row.
  const own = await db.shopCustomer.findFirst({ where: { id: customerId, orgId }, select: { id: true } });
  if (!own) throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in.');
  const updated = await db.shopCustomer.update({
    where: { id: customerId },
    data: { name, phone, ...(input.birthday !== undefined ? { birthday: input.birthday } : {}) },
    select: { id: true, email: true, name: true, phone: true, birthday: true, createdAt: true },
  });
  return { id: updated.id, email: updated.email, name: updated.name, phone: updated.phone, birthday: updated.birthday, createdAt: updated.createdAt };
}

// ---------------------------------------------------------------------------
// Saved addresses (max MAX_ADDRESSES; the TEXT is copied onto orders)
// ---------------------------------------------------------------------------

export type CustomerAddress = {
  id: string;
  label: string;
  recipientName: string;
  phone: string;
  address: string;
  isDefault: boolean;
};

export async function listShopCustomerAddresses(orgId: string, customerId: string): Promise<CustomerAddress[]> {
  const own = await db.shopCustomer.findFirst({ where: { id: customerId, orgId }, select: { id: true } });
  if (!own) throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in.');
  const rows = await db.shopCustomerAddress.findMany({
    where: { customerId },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
  });
  return rows.map((r) => ({
    id: r.id, label: r.label, recipientName: r.recipientName, phone: r.phone, address: r.address, isDefault: r.isDefault,
  }));
}

export async function addShopCustomerAddress(
  orgId: string,
  customerId: string,
  input: { label: string; recipientName: string; phone: string; address: string; isDefault?: boolean }
): Promise<CustomerAddress> {
  const own = await db.shopCustomer.findFirst({ where: { id: customerId, orgId }, select: { id: true } });
  if (!own) throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in.');

  const label = input.label.trim() || 'Delivery address';
  const recipientName = validateName(input.recipientName);
  const phone = input.phone.trim();
  if (!PHONE_RE.test(phone)) throw new ApiError(400, 'VALIDATION_ERROR', 'Please provide a valid phone number for this address.');
  const address = input.address.trim();
  if (address.length < 10 || address.length > 500) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Please provide the full delivery address (10–500 characters).');
  }

  const count = await db.shopCustomerAddress.count({ where: { customerId } });
  if (count >= MAX_ADDRESSES) {
    throw new ApiError(400, 'TOO_MANY_ADDRESSES', `You can save at most ${MAX_ADDRESSES} addresses. Remove one first.`);
  }

  const makeDefault = input.isDefault === true || count === 0;
  if (makeDefault) {
    await db.shopCustomerAddress.updateMany({ where: { customerId }, data: { isDefault: false } });
  }
  const created = await db.shopCustomerAddress.create({
    data: { customerId, label: label.slice(0, 60), recipientName, phone, address, isDefault: makeDefault },
  });
  return {
    id: created.id, label: created.label, recipientName: created.recipientName,
    phone: created.phone, address: created.address, isDefault: created.isDefault,
  };
}

export async function removeShopCustomerAddress(orgId: string, customerId: string, addressId: string): Promise<void> {
  const own = await db.shopCustomer.findFirst({ where: { id: customerId, orgId }, select: { id: true } });
  if (!own) throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in.');
  const removed = await db.shopCustomerAddress.deleteMany({ where: { id: addressId, customerId } });
  if (removed.count === 0) throw new ApiError(404, 'ADDRESS_NOT_FOUND', 'That address was not found.');
}

export async function setDefaultShopCustomerAddress(orgId: string, customerId: string, addressId: string): Promise<void> {
  const own = await db.shopCustomer.findFirst({ where: { id: customerId, orgId }, select: { id: true } });
  if (!own) throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in.');
  const target = await db.shopCustomerAddress.findFirst({ where: { id: addressId, customerId }, select: { id: true } });
  if (!target) throw new ApiError(404, 'ADDRESS_NOT_FOUND', 'That address was not found.');
  await db.$transaction([
    db.shopCustomerAddress.updateMany({ where: { customerId }, data: { isDefault: false } }),
    db.shopCustomerAddress.update({ where: { id: addressId }, data: { isDefault: true } }),
  ]);
}

// ---------------------------------------------------------------------------
// Order history (own orders only — never an enumeration oracle)
// ---------------------------------------------------------------------------

export type CustomerOrderRow = {
  id: string;
  number: string;
  status: string;
  fulfilment: string;
  itemsTotal: number;
  deliveryFee: number; // Stage 6 snapshot — the page shows the PAYABLE total
  discountAmount: number; // Stage 7 snapshot — 0 = no coupon on this order
  couponCode: string | null; // Stage 7 snapshot — the applied code, if any
  promotionDiscount: number; // Task 57 snapshot — 0 = no storewide promo on this order
  itemCount: number;
  createdAt: Date;
};

export async function listShopCustomerOrders(
  orgId: string,
  customerId: string,
  page: number,
  pageSize: number
): Promise<{ items: CustomerOrderRow[]; total: number; page: number; pageSize: number }> {
  const own = await db.shopCustomer.findFirst({ where: { id: customerId, orgId }, select: { id: true } });
  if (!own) throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in.');
  const take = Math.min(50, Math.max(1, pageSize));
  const p = Math.max(1, page);
  const where = { customerId };
  const [rows, total] = await Promise.all([
    db.shopOrder.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take,
      skip: (p - 1) * take,
      select: { id: true, number: true, status: true, fulfilment: true, itemsTotal: true, deliveryFee: true, discountAmount: true, promotionDiscount: true, couponCode: true, itemCount: true, createdAt: true },
    }),
    db.shopOrder.count({ where }),
  ]);
  return { items: rows, total, page: p, pageSize: take };
}

/** A customer's own order detail, or 404 — other people's orders do not exist here. */
export async function getShopCustomerOrder(
  orgId: string,
  customerId: string,
  number: string
) {
  const own = await db.shopCustomer.findFirst({ where: { id: customerId, orgId }, select: { id: true } });
  if (!own) throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in.');
  // Hub (ORD-000007), branch (ORD-TMA-000001) or Task 48 merchant-unique
  // (REP-ORD000013-2026) number forms — shape-checked.
  if (!/^(?:ORD(?:-[A-Z0-9]{2,8})?-[0-9]{4,10}|[A-Z0-9]{2,8}-ORD[0-9]{4,10}-[0-9]{4})$/.test(number)) {
    throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');
  }
  const order = await db.shopOrder.findFirst({
    where: { number, customerId, orgId },
    select: {
      id: true, number: true, status: true, fulfilment: true, address: true, note: true,
      itemsTotal: true, deliveryFee: true, deliveryZoneName: true, itemCount: true, cancelReason: true, createdAt: true,
      discountAmount: true, couponCode: true,
      promotionDiscount: true, promotionsApplied: true, // Task 57 — promo savings snapshot
      paymentMethod: true, paymentStatus: true, paidAt: true,
      items: { orderBy: { name: 'asc' }, select: { id: true, name: true, unitPrice: true, quantity: true, lineTotal: true } },
      events: { orderBy: { createdAt: 'asc' }, select: { id: true, fromStatus: true, toStatus: true, note: true, createdAt: true } },
      // Task 54 — the parcel on this order (null = not packed yet). Only the
      // customer-safe fields: code + status + timestamps.
      parcel: { select: { code: true, status: true, packedAt: true, dispatchedAt: true, createdAt: true } },
    },
  });
  if (!order) throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');
  return order;
}

/**
 * Task 61 — a customer cancels their OWN order. The honest contract:
 *   - Only PENDING orders (before our team confirms by phone) — once
 *     confirmed, preparing, ready or completed, the customer talks to us
 *     instead (WhatsApp the shop line) so goods-in-hand stay coordinated.
 *   - Never under a live Paystack attempt (the same rule as staff cancels):
 *     a late verified payment must never land on a cancelled order.
 *   - The stock the order was holding is released back to the shelf, any
 *     parcel is voided, and the timeline records the customer's own reason —
 *     exactly the staff path, with the actor honestly absent (the customer).
 *   - The CANCELLED lifecycle SMS + in-app notification fire after the
 *     commit (admin toggles respected), so every surface stays consistent.
 */
export async function cancelOwnShopOrder(
  orgId: string,
  customerId: string,
  number: string,
  reason: string
): Promise<{ id: string; number: string }> {
  const own = await db.shopCustomer.findFirst({ where: { id: customerId, orgId }, select: { id: true } });
  if (!own) throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in.');
  const clean = reason.trim();
  if (clean.length < 3 || clean.length > 300) {
    throw new ApiError(400, 'CANCEL_REASON_REQUIRED', 'Tell us why you are cancelling (3–300 characters) — it helps us serve you better.');
  }
  if (!/^(?:ORD(?:-[A-Z0-9]{2,8})?-[0-9]{4,10}|[A-Z0-9]{2,8}-ORD[0-9]{4,10}-[0-9]{4})$/.test(number)) {
    throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');
  }

  const order = await db.shopOrder.findFirst({
    where: { number, customerId, orgId },
    select: { id: true, number: true, status: true, paymentMethod: true, paymentStatus: true },
  });
  if (!order) throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');
  if (order.status !== 'PENDING') {
    throw new ApiError(
      409,
      'CANCEL_TOO_LATE',
      order.status === 'CANCELLED'
        ? 'This order is already cancelled.'
        : order.status === 'COMPLETED'
          ? 'This order is completed — if something is wrong, request a return from the order page instead.'
          : `Our team has already ${order.status === 'READY' ? 'prepared this order' : 'confirmed this order'} — call or WhatsApp us and we will sort it out together.`
    );
  }
  // Paid orders never self-cancel: refunds are a staff, money-moving action.
  if (order.paymentStatus === 'PAID') {
    throw new ApiError(409, 'PAID_NOT_SELF_CANCELLABLE', 'This order is already paid — call or WhatsApp us and we will arrange the refund with you.');
  }
  const liveAttempt = await db.gatewayPayment.findFirst({
    where: { shopOrderId: order.id, status: { in: ['pending', 'processing'] } },
    select: { reference: true },
  });
  if (liveAttempt) {
    throw new ApiError(409, 'PAYMENT_ATTEMPT_ACTIVE', `A Paystack payment (${liveAttempt.reference}) is still in progress on this order — wait for it to complete or expire, then cancel.`);
  }

  await db.$transaction(async (tx) => {
    await tx.shopOrder.update({
      where: { id: order.id },
      data: { status: 'CANCELLED', cancelReason: clean },
    });
    await releaseReservations(tx, order.id); // the held stock returns to the shelf
    await voidParcelsForOrder(tx, order.id); // any parcel is voided, row kept as audit
    await tx.shopOrderEvent.create({
      data: { orderId: order.id, fromStatus: 'PENDING', toStatus: 'CANCELLED', note: `Cancelled by you: ${clean}`, actorId: null },
    });
  });

  // After the commit, exactly like the staff path: the lifecycle SMS (admin
  // toggles) and the customer's in-app bell. Neither ever throws.
  await sendOrderSmsByOrderId(orgId, order.id, 'CANCELLED');
  await notifyShopOrderCustomer(orgId, order.id, 'CANCELLED');

  return { id: order.id, number: order.number };
}
