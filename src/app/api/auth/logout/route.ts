import { route, audit } from '@/lib/api';
import { revokeSession, SESSION_COOKIE } from '@/lib/auth';
import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';

export const POST = route({}, async (ctx) => {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) await revokeSession(token);
  if (ctx.user) {
    await audit({ orgId: ctx.user.orgId, userId: ctx.user.id, action: 'auth.logout', entityType: 'User', entityId: ctx.user.id });
  }
  const res = NextResponse.json({ ok: true, data: { loggedOut: true } });
  res.cookies.set(SESSION_COOKIE, '', { httpOnly: true, path: '/', maxAge: 0 });
  return res;
});
