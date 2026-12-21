// Repent Enterprise — authentication: scrypt password hashing, DB-backed sessions,
// login rate limiting. Developed and Powered by KINGSTECH PLC.
import crypto from 'crypto';
import { cookies } from 'next/headers';
import { db } from '@/lib/db';

export const SESSION_COOKIE = 're_session';
const SESSION_HOURS = 12;
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_WINDOW_MIN = 15;

// ---------- password hashing (scrypt — standard, memory-hard KDF) ----------
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  try {
    const [scheme, salt, hash] = stored.split('$');
    if (scheme !== 'scrypt' || !salt || !hash) return false;
    const check = crypto.scryptSync(password, salt, 64);
    return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), check);
  } catch {
    return false;
  }
}

// ---------- user lookup by identifier (Task 65: email OR username) ----------
/** Lowercase-normalize a sign-in identifier (email or username). */
export function normalizeIdentifier(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Find an active-or-not user by email OR username (case-insensitive).
 *  Emails are tried by their nature; usernames are matched exactly on the
 *  lowercased column. Returns the user with role included or null. */
export async function findUserByIdentifier(identifier: string) {
  const id = normalizeIdentifier(identifier);
  if (!id) return null;
  const emailHit = await db.user.findUnique({ where: { email: id }, include: { role: true } });
  if (emailHit) return emailHit;
  const usernameHit = await db.user.findFirst({ where: { username: id }, include: { role: true } });
  return usernameHit ?? null;
}

// ---------- sessions ----------
function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export async function createSession(userId: string, ip?: string, userAgent?: string): Promise<string> {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_HOURS * 3600 * 1000);
  await db.session.create({
    data: { tokenHash: hashToken(token), userId, expiresAt, ip, userAgent },
  });
  return token;
}

export async function revokeSession(token: string) {
  await db.session.updateMany({
    where: { tokenHash: hashToken(token) },
    data: { revokedAt: new Date() },
  });
}

export type SessionUser = {
  id: string;
  orgId: string | null;
  email: string;
  name: string;
  isActive: boolean;
  isSuperAdmin: boolean;
  branchId: string | null;
  storefrontId: string | null;
  roleId: string | null;
  roleName: string | null;
  permissions: string[];
};

export async function getSessionUser(): Promise<SessionUser | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return getSessionUserByToken(token);
}

/** The token of the CURRENT request's session (null when signed out) — used by
 *  self-service password changes to keep this session alive while every OTHER
 *  session is revoked. */
export async function currentSessionToken(): Promise<string | null> {
  const store = await cookies();
  return store.get(SESSION_COOKIE)?.value ?? null;
}

export async function getSessionUserByToken(token: string): Promise<SessionUser | null> {
  const session = await db.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: {
      user: {
        include: {
          role: { include: { permissions: true } },
        },
      },
    },
  });
  if (!session) return null;
  if (session.revokedAt || session.expiresAt < new Date() || !session.user.isActive) return null;
  const u = session.user;
  return {
    id: u.id,
    orgId: u.orgId,
    email: u.email,
    name: u.name,
    isActive: u.isActive,
    isSuperAdmin: u.isSuperAdmin,
    branchId: u.branchId,
    storefrontId: u.storefrontId,
    roleId: u.roleId,
    roleName: u.role?.name ?? null,
    permissions: u.role?.permissions.map((p) => p.permission) ?? [],
  };
}

// ---------- login rate limiting ----------
export async function isRateLimited(email: string, ip?: string): Promise<boolean> {
  const since = new Date(Date.now() - LOCK_WINDOW_MIN * 60 * 1000);
  const failed = await db.loginAttempt.count({
    where: { email: email.toLowerCase(), success: false, createdAt: { gte: since }, ...(ip ? { ip } : {}) },
  });
  return failed >= MAX_FAILED_ATTEMPTS;
}

export async function recordLoginAttempt(email: string, ip: string | undefined, success: boolean) {
  await db.loginAttempt.create({ data: { email: email.toLowerCase(), ip, success } });
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_HOURS * 3600,
  };
}
