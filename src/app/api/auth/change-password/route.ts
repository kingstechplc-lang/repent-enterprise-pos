// Repent Enterprise — self-service password change (Task 65).
// Session-authenticated. Two callers:
//   1. The mandatory change-password gate (admin-issued credentials): the
//      user JUST authenticated, so only the new password is required.
//   2. The account-menu "Change password": sends currentPassword too, which
//      is verified before anything changes.
// On success: the new hash is stored, the must-change flag clears, and every
// OTHER session is revoked (this session stays alive) so other devices must
// sign in again with the new password.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { hashPassword, verifyPassword, currentSessionToken } from '@/lib/auth';
import crypto from 'crypto';

const schema = z.object({
  currentPassword: z.string().min(1).max(128).optional(),
  newPassword: z.string().min(8, 'Password must be at least 8 characters.').max(128, 'Password must be at most 128 characters.'),
});

export const POST = route({}, async (ctx) => {
  const { currentPassword, newPassword } = validate(schema, ctx.body);

  const user = await db.user.findUnique({ where: { id: ctx.user.id } });
  if (!user) throw new ApiError(404, 'NOT_FOUND', 'Account not found.');
  if (!user.isActive) throw new ApiError(403, 'ACCOUNT_DISABLED', 'This account has been deactivated.');

  // When the caller proves knowledge of the current password, verify it.
  if (currentPassword !== undefined && !verifyPassword(currentPassword, user.passwordHash)) {
    throw new ApiError(400, 'CURRENT_PASSWORD_WRONG', 'Your current password is not correct.');
  }

  // The gate's whole purpose is leaving the admin-issued password behind.
  if (verifyPassword(newPassword, user.passwordHash)) {
    throw new ApiError(400, 'SAME_PASSWORD', 'Choose a password you have not used on this account before.');
  }

  const wasFlagged = user.mustChangePassword;
  await db.user.update({
    where: { id: user.id },
    data: { passwordHash: hashPassword(newPassword), mustChangePassword: false },
  });

  // Revoke every OTHER session — other devices sign in with the new password.
  const token = await currentSessionToken();
  const keepHash = token ? crypto.createHash('sha256').update(token).digest('hex') : '__none__';
  await db.session.updateMany({
    where: { userId: user.id, revokedAt: null, tokenHash: { not: keepHash } },
    data: { revokedAt: new Date() },
  });

  await audit({
    orgId: user.orgId,
    branchId: user.branchId,
    userId: user.id,
    action: 'user.password_changed',
    entityType: 'User',
    entityId: user.id,
    meta: { email: user.email, self: true, fromMustChangeGate: wasFlagged },
  });

  return { ok: true, mustChangePassword: false };
});
