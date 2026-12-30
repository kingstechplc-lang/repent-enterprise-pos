// Repent Enterprise — stateless email unsubscribe tokens (Task 81).
// Developed and Powered by KINGSTECH PLC.
//
// Marketing emails carry a one-click unsubscribe link. The token is
// stateless: `b64url(payload).hmac` where payload is
// {k:'c'|'s', id, exp} — no DB row, no session, and the HMAC key is the
// org's credential-store signing key (env INTEGRATION_ENC_KEY or the
// org's persisted random key). The public route verifies the signature,
// then flips the MARKETING consent OFF in the same consent ledgers the
// registration opt-in writes (CustomerConsent / ShopCustomerConsent).
import { createHmac, timingSafeEqual } from 'crypto';
import { db } from '@/lib/db';
import { audit } from '@/lib/api';
import { getOrgSigningKey } from '@/lib/integrations-config';

/** Public base of THIS deployment (for links we put in outbound messages). */
export function commsPublicBaseUrl(): string | null {
  const explicit = process.env.COMMS_PUBLIC_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, '');
  const vercel = process.env.VERCEL_URL?.trim();
  if (vercel) return `https://${vercel}`;
  const site = process.env.SITE_HOST?.trim();
  if (site) return site.startsWith('http') ? site.replace(/\/+$/, '') : `https://${site.replace(/\/+$/, '')}`;
  return null;
}

const TOKEN_TEN_YEARS_MS = 10 * 365 * 24 * 60 * 60 * 1000;

function b64url(s: string): string {
  return Buffer.from(s, 'utf8').toString('base64url');
}

function signPayload(payloadB64: string, key: Buffer): string {
  return createHmac('sha256', key).update(payloadB64).digest('base64url');
}

export async function buildUnsubscribeToken(orgId: string, kind: 'CUSTOMER' | 'SHOP_CUSTOMER', id: string): Promise<string | null> {
  try {
    const key = await getOrgSigningKey(orgId);
    const payload = b64url(JSON.stringify({ o: orgId, k: kind === 'CUSTOMER' ? 'c' : 's', id, exp: Date.now() + TOKEN_TEN_YEARS_MS }));
    return `${payload}.${signPayload(payload, key)}`;
  } catch {
    return null;
  }
}

export async function buildUnsubscribeUrl(orgId: string, kind: 'CUSTOMER' | 'SHOP_CUSTOMER', id: string): Promise<string | null> {
  const token = await buildUnsubscribeToken(orgId, kind, id);
  if (!token) return null;
  const base = commsPublicBaseUrl();
  if (!base) return null;
  return `${base}/api/public/shop/unsubscribe?token=${encodeURIComponent(token)}`;
}

export type UnsubscribeTarget = { orgId: string; kind: 'CUSTOMER' | 'SHOP_CUSTOMER'; id: string };

/** Self-contained token: carries its own org — the public route never guesses. */
export async function verifyUnsubscribeToken(token: string): Promise<UnsubscribeTarget | null> {
  try {
    const [payloadB64, sig] = String(token ?? '').split('.');
    if (!payloadB64 || !sig) return null;
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (typeof payload?.o !== 'string' || typeof payload?.id !== 'string' || (payload.k !== 'c' && payload.k !== 's')) return null;
    if (typeof payload.exp !== 'number' || payload.exp < Date.now()) return null;
    const key = await getOrgSigningKey(payload.o); // unknown org → random throwaway key → sig mismatch
    const expected = Buffer.from(signPayload(payloadB64, key));
    const received = Buffer.from(sig);
    if (expected.length !== received.length || expected.length === 0) return null;
    if (!timingSafeEqual(expected, received)) return null;
    return { orgId: payload.o, kind: payload.k === 'c' ? 'CUSTOMER' : 'SHOP_CUSTOMER', id: payload.id };
  } catch {
    return null;
  }
}

/**
 * Flips MARKETING consent OFF (the ledger the registration opt-in wrote —
 * the same row future campaigns consult before sending) and audits the
 * action. Never throws.
 */
export async function revokeMarketingConsent(orgId: string, target: { kind: 'CUSTOMER' | 'SHOP_CUSTOMER'; id: string }, source = 'email-unsubscribe'): Promise<boolean> {
  try {
    const now = new Date();
    if (target.kind === 'CUSTOMER') {
      const existing = await db.customerConsent.findUnique({ where: { customerId_type: { customerId: target.id, type: 'MARKETING' } } });
      if (existing) {
        if (existing.granted) {
          await db.customerConsent.update({ where: { id: existing.id }, data: { granted: false, revokedAt: now, source, updatedAt: now } });
        }
      } else {
        await db.customerConsent.create({ data: { customerId: target.id, type: 'MARKETING', granted: false, source, revokedAt: now } });
      }
    } else {
      const existing = await db.shopCustomerConsent.findUnique({ where: { customerId_type: { customerId: target.id, type: 'MARKETING' } } });
      if (existing) {
        if (existing.granted) {
          await db.shopCustomerConsent.update({ where: { id: existing.id }, data: { granted: false, revokedAt: now, source, updatedAt: now } });
        }
      } else {
        await db.shopCustomerConsent.create({ data: { customerId: target.id, type: 'MARKETING', granted: false, source, revokedAt: now } });
      }
    }
    await audit({
      orgId,
      action: 'comms.marketing.unsubscribe',
      entityType: target.kind === 'CUSTOMER' ? 'Customer' : 'ShopCustomer',
      entityId: target.id,
      outcome: 'SUCCESS',
      meta: { source },
    });
    return true;
  } catch (err: any) {
    console.error('[comms] unsubscribe failed:', err?.message ?? err);
    return false;
  }
}
