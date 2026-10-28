// Repent Enterprise — login endpoint with rate limiting and audit.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { verifyPassword, createSession, isRateLimited, recordLoginAttempt, sessionCookieOptions, SESSION_COOKIE } from '@/lib/auth';
import { db } from '@/lib/db';
import { NextResponse } from 'next/server';

const schema = z.object({ email: z.string().email(), password: z.string().min(1) });

export const POST = route({ public: true }, async (ctx) => {
  const { email, password } = validate(schema, ctx.body);

  if (await isRateLimited(email, ctx.ip)) {
    throw new ApiError(429, 'RATE_LIMITED', 'Too many failed attempts. Please wait 15 minutes and try again.');
  }

  const user = await db.user.findUnique({ where: { email: email.toLowerCase() }, include: { role: true } });
  const valid = user && verifyPassword(password, user.passwordHash);

  await recordLoginAttempt(email, ctx.ip, !!valid);

  if (!valid || !user) {
    await audit({ action: 'auth.login', outcome: 'FAILURE', meta: { email } });
    throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }
  if (!user.isActive) {
    throw new ApiError(403, 'ACCOUNT_DISABLED', 'This account has been deactivated. Contact an administrator.');
  }

  const token = await createSession(user.id, ctx.ip, ctx.req.headers.get('user-agent') ?? undefined);
  await db.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  await audit({ orgId: user.orgId, userId: user.id, action: 'auth.login', entityType: 'User', entityId: user.id, meta: { ip: ctx.ip } });

  const res = NextResponse.json({ ok: true, data: { id: user.id, name: user.name, email: user.email } });
  res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
  return res;
});
