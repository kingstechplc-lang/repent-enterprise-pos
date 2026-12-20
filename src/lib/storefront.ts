// Repent Enterprise — storefront (shop) scope resolution.
// A storefront is a SHOP within a branch (e.g. Tepa Provisions Shop). Users can
// be SHOP-BOUND (User.storefrontId set): their POS, dashboard and sales views
// are locked to that one shop and can never be widened by request parameters.
// Non-bound users (branch managers, super admins) may OPTIONALLY narrow their
// view to a single shop via ?storefrontId=… — the super admin can therefore
// monitor and manage every shop while cashiers only ever see their own.
// Developed and Powered by KINGSTECH PLC.
import { ApiError } from '@/lib/api';
import type { SessionUser } from '@/lib/auth';
import { db } from '@/lib/db';

export type StorefrontScope = {
  id: string;
  name: string;
  code: string;
  branchId: string;
  /** true when derived from the USER's own assignment (unbypassable) */
  forced: boolean;
} | null;

/**
 * Resolve the effective storefront (shop) scope for a request.
 *
 * @param user           session user
 * @param branchScope    effective branch scope for the request (null = all branches)
 * @param requested      ?storefrontId value — 'all' or empty clears the scope for
 *                       users who are allowed to see more than one shop
 * @param opts.required  when true, a resolved storefront (user-bound) is REQUIRED —
 *                       used by POS bootstrap/checkout so shop cashiers always sell
 *                       through their shop
 */
export async function resolveStorefront(
  user: SessionUser,
  branchScope: string | null | undefined,
  requested: string | null | undefined,
  opts: { required?: boolean } = {},
): Promise<StorefrontScope> {
  // 1) Shop-bound user: their assignment ALWAYS wins and cannot be overridden.
  if (user.storefrontId) {
    const sf = await db.storefront.findUnique({ where: { id: user.storefrontId } });
    if (!sf || sf.orgId !== user.orgId) {
      throw new ApiError(403, 'STOREFRONT_INVALID', 'Your assigned shop no longer exists. Ask a manager to reassign you.');
    }
    if (requested && requested !== 'all' && requested !== sf.id) {
      throw new ApiError(403, 'STOREFRONT_FORBIDDEN', 'You can only access your own shop.');
    }
    if (branchScope && sf.branchId !== branchScope) {
      // Data-integrity guard: a shop cashier's branch must match their shop.
      throw new ApiError(403, 'STOREFRONT_FORBIDDEN', 'Your shop belongs to a different branch.');
    }
    if (!sf.isActive) {
      throw new ApiError(403, 'STOREFRONT_INACTIVE', 'Your shop is deactivated. Ask a manager.');
    }
    return { id: sf.id, name: sf.name, code: sf.code, branchId: sf.branchId, forced: true };
  }

  // 2) Optional narrowing for branch managers / super admins.
  if (!requested || requested === 'all') {
    if (opts.required) {
      throw new ApiError(400, 'STOREFRONT_REQUIRED', 'Select a shop for this operation.');
    }
    return null;
  }
  const sf = await db.storefront.findUnique({ where: { id: requested } });
  if (!sf || sf.orgId !== user.orgId) {
    throw new ApiError(400, 'STOREFRONT_INVALID', 'The selected shop does not exist.');
  }
  if (branchScope && sf.branchId !== branchScope) {
    throw new ApiError(403, 'STOREFRONT_FORBIDDEN', 'That shop belongs to a different branch.');
  }
  return { id: sf.id, name: sf.name, code: sf.code, branchId: sf.branchId, forced: false };
}

/**
 * Category ids a storefront is allowed to sell — null means ALL categories
 * (same semantics as POS category access on users).
 */
export function storefrontCategoryFilter(categoryIds: string[]): string[] | null {
  return categoryIds.length > 0 ? categoryIds : null;
}
