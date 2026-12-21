// Repent Enterprise — login endpoint with rate limiting and audit.
// Task 65: the identifier field accepts an email address OR a username —
// the lookup tries the email column first, then the username column.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import {
  verifyPassword, createSession, isRateLimited, recordLoginAttempt,
  sessionCookieOptions, SESSION_COOKIE, findUserByIdentifier, normalizeIdentifier,
} from '@/lib/auth';
import { db } from '@/lib/db';
import { NextResponse } from 'next/server';

const schema = z.object({
  identifier: z.string().trim().min(3, 'Enter your email or username.').max(190).optional(),
  // Backward compatibility: earlier clients send `email`.
  email: z.string().trim().min(3).max(190).optional(),
  password: z.string().min(1),
});

export const POST = route({ public: true }, async (ctx) => {
  const body = validate(schema, ctx.body);
  const identifier = normalizeIdentifier(body.identifier ?? body.email ?? '');
  const { password } = body;

  if (!identifier) throw new ApiError(400, 'VALIDATION_ERROR', 'Enter your email or username.');

  if (await isRateLimited(identifier, ctx.ip)) {
    throw new ApiError(429, 'RATE_LIMITED', 'Too many failed attempts. Please wait 15 minutes and try again.');
  }

  const user = await findUserByIdentifier(identifier);
  const valid = user && verifyPassword(password, user.passwordHash);

  await recordLoginAttempt(identifier, ctx.ip, !!valid);

  if (!valid || !user) {
    await audit({ action: 'auth.login', outcome: 'FAILURE', meta: { identifier } });
    throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email/username or password.');
  }
  if (!user.isActive) {
    throw new ApiError(403, 'ACCOUNT_DISABLED', 'This account has been deactivated. Contact an administrator.');
  }

  const token = await createSession(user.id, ctx.ip, ctx.req.headers.get('user-agent') ?? undefined);
  await db.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  await audit({ orgId: user.orgId, userId: user.id, action: 'auth.login', entityType: 'User', entityId: user.id, meta: { ip: ctx.ip, identifier } });

  const res = NextResponse.json({
    ok: true,
    data: {
      id: user.id,
      name: user.name,
      email: user.email,
      username: user.username,
      // Task 65 — drives the mandatory change-password gate for admin-issued credentials.
      mustChangePassword: user.mustChangePassword,
    },
  });
  res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
  return res;
});
