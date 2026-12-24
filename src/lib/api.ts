// Repent Enterprise — API route wrapper: authentication, permission enforcement,
// branch scoping, zod validation, safe error handling, audit logging.
// Developed and Powered by KINGSTECH PLC.
import { NextRequest, NextResponse } from 'next/server';
import { ZodType } from 'zod';
import { getSessionUser, SessionUser } from '@/lib/auth';
import { hasPermission } from '@/lib/permissions';
import { enforceRateLimit } from '@/lib/rate-limit';
import { db } from '@/lib/db';
import { ensureIntegrationCredentials } from '@/lib/integrations-config';

export class ApiError extends Error {
  code: string;
  status: number;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export type RouteCtx = {
  req: NextRequest;
  user: SessionUser;
  params: Record<string, string>;
  searchParams: URLSearchParams;
  body: any;
  ip?: string;
};

type HandlerFn = (ctx: RouteCtx) => Promise<unknown>;

type RouteOptions = {
  permission?: string;
  /** permit unauthenticated access (e.g. login, setup status) */
  public?: boolean;
  /**
   * Rate-limit bucket for this route (e.g. 'public.shop.read'). When set,
   * every request is checked against an in-memory sliding window keyed by
   * client IP (src/lib/rate-limit.ts). Intended for PUBLIC endpoints;
   * authenticated internal routes stay unthrottled as before.
   */
  rateLimit?: string;
  /** optional per-route override of the env-configured request budget */
  rateLimitMax?: number;
};

export function ok(data: unknown, status = 200) {
  return NextResponse.json({ ok: true, data }, { status });
}

export function fail(status: number, code: string, message: string, details?: unknown) {
  return NextResponse.json({ ok: false, error: { code, message, ...(details !== undefined ? { details } : {}) } }, { status });
}

function clientIp(req: NextRequest): string | undefined {
  return req.headers.get('x-real-ip') || req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || undefined;
}

/**
 * Wraps a route handler with auth + permission + validation + safe errors.
 * Usage: export const GET = route({ permission: 'products.view' }, async (ctx) => {...})
 */
export function route(opts: RouteOptions, fn: HandlerFn) {
  return async (req: NextRequest, routeCtx?: { params?: Promise<Record<string, string>> }) => {
    try {
      if (opts.rateLimit) {
        const verdict = enforceRateLimit(req, opts.rateLimit, opts.rateLimitMax);
        if (!verdict.allowed) {
          return NextResponse.json(
            {
              ok: false,
              error: {
                code: 'RATE_LIMITED',
                message: 'Too many requests. Please slow down and try again shortly.',
                details: { retryAfterSeconds: verdict.retryAfterSeconds },
              },
            },
            { status: 429, headers: { 'Retry-After': String(verdict.retryAfterSeconds) } }
          );
        }
      }
      const user = await getSessionUser();
      if (!opts.public && !user) throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in.');
      if (!opts.public && user) {
        if (!user.isActive) throw new ApiError(403, 'ACCOUNT_DISABLED', 'Your account is deactivated.');
        if (!hasPermission(user.permissions, user.isSuperAdmin, opts.permission)) {
          throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to perform this action.');
        }
      }
      // Credential resolution (Task 71): before every AUTHENTICATED handler,
      // make sure this instance sees the merged credential view — dashboard
      // values (Integrations module, encrypted in the org's Settings) take
      // precedence over environment variables. Cached per TTL window, so this
      // is one small promise-hit per request after the first. Public routes
      // that need credentials (the Paystack webhook, the cron digest) call
      // ensureIntegrationCredentials() themselves — a DB read on every public
      // shop request would be a waste.
      if (user) {
        await ensureIntegrationCredentials(user.orgId ?? undefined);
      }
      const params = routeCtx?.params ? await routeCtx.params : {};
      let body: any = undefined;
      if (req.method === 'POST' || req.method === 'PATCH' || req.method === 'PUT' || req.method === 'DELETE') {
        // JSON bodies only. Multipart/form-data uploads are read by the route
        // handler itself (reading them here would disturb the request stream).
        if ((req.headers.get('content-type') || '').includes('application/json')) {
          try {
            body = await req.json();
          } catch {
            body = {};
          }
        } else {
          body = {};
        }
      }
      const result = await fn({
        req,
        user: user as SessionUser,
        params,
        searchParams: req.nextUrl.searchParams,
        body,
        ip: clientIp(req),
      });
      if (result instanceof NextResponse || result instanceof Response) return result as NextResponse;
      return ok(result);
    } catch (err: any) {
      if (err instanceof ApiError) return fail(err.status, err.code, err.message, err.details);
      console.error(`[api] ${req.method} ${req.nextUrl.pathname}:`, err?.message ?? err);
      return fail(500, 'INTERNAL', 'An unexpected error occurred. Please try again.');
    }
  };
}

/** Validates body against a zod schema; throws ApiError with field details on failure. */
export function validate<T>(schema: ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issues = result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid input.', issues);
  }
  return result.data;
}

/**
 * Branch scoping: a branch-restricted user may only access their own branch.
 * Returns the effective branchId (user's branch overrides; null = all branches for org-wide users).
 */
export function resolveBranchScope(user: SessionUser, requestedBranchId?: string | null): string | null {
  if (user.branchId) {
    if (requestedBranchId && requestedBranchId !== user.branchId) {
      throw new ApiError(403, 'BRANCH_FORBIDDEN', 'You do not have access to this branch.');
    }
    return user.branchId;
  }
  return requestedBranchId || null;
}

/** Require that a specific branchId is set (for branch-bound operations like sales). */
export function requireBranch(user: SessionUser, requestedBranchId?: string | null): string {
  const b = resolveBranchScope(user, requestedBranchId);
  if (!b) throw new ApiError(400, 'BRANCH_REQUIRED', 'A branch must be selected for this operation.');
  return b;
}

export async function audit(
  data: {
    orgId?: string | null;
    branchId?: string | null;
    userId?: string | null;
    action: string;
    entityType?: string;
    entityId?: string;
    outcome?: 'SUCCESS' | 'FAILURE';
    reason?: string;
    meta?: Record<string, unknown>;
  }
) {
  try {
    await db.auditLog.create({
      data: {
        orgId: data.orgId ?? undefined,
        branchId: data.branchId ?? undefined,
        userId: data.userId ?? undefined,
        action: data.action,
        entityType: data.entityType,
        entityId: data.entityId,
        outcome: data.outcome ?? 'SUCCESS',
        reason: data.reason,
        meta: data.meta ? safeJson(data.meta) : undefined,
      },
    });
  } catch (e) {
    console.error('[audit] failed to write audit log', e);
  }
}

export function safeJson(obj: unknown): string | undefined {
  try {
    const s = JSON.stringify(obj);
    if (s && s.length > 8000) return undefined;
    return s;
  } catch {
    return undefined;
  }
}

/** Pagination helper — reads page/pageSize, returns take/skip and meta. */
export function pagination(searchParams: URLSearchParams, defaultSize = 25) {
  const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
  const pageSize = Math.min(200, Math.max(1, parseInt(searchParams.get('pageSize') || String(defaultSize), 10) || defaultSize));
  return { page, pageSize, take: pageSize, skip: (page - 1) * pageSize };
}

export function listResponse(items: unknown[], total: number, page: number, pageSize: number) {
  return { items, total, page, pageSize };
}
