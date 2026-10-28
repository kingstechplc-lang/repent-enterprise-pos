// Repent Enterprise — audit log viewer: paginated, filterable trail of every
// security-relevant action. meta JSON is parsed for display; secrets are never
// logged by writers. Read-only — the log is append-only by design.
// Developed and Powered by KINGSTECH PLC.
import { Prisma } from '@prisma/client';
import { route, pagination, listResponse } from '@/lib/api';
import { db } from '@/lib/db';

function parseDate(v: string | null, endOfDay = false): Date | undefined {
  if (!v) return undefined;
  const iso = v.length === 10 ? `${v}T${endOfDay ? '23:59:59.999' : '00:00:00'}` : v;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? undefined : d;
}

export const GET = route({ permission: 'audit.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const sp = ctx.searchParams;
  const { page, pageSize, take, skip } = pagination(sp, 25);

  const q = sp.get('q')?.trim() ?? '';
  const userId = sp.get('userId')?.trim() ?? '';
  const action = sp.get('action')?.trim() ?? '';
  const outcome = sp.get('outcome')?.trim() === 'FAILURE' ? 'FAILURE' : sp.get('outcome')?.trim() === 'SUCCESS' ? 'SUCCESS' : '';
  const from = parseDate(sp.get('dateFrom'));
  const to = parseDate(sp.get('dateTo'), true);
  const branchId = sp.get('branchId')?.trim() || null;

  const where: Prisma.AuditLogWhereInput = {
    orgId,
    ...(q ? { OR: [{ action: { contains: q, mode: 'insensitive' } }, { entityType: { contains: q, mode: 'insensitive' } }, { entityId: { contains: q, mode: 'insensitive' } }, { reason: { contains: q, mode: 'insensitive' } }] } : {}),
    ...(userId ? { userId } : {}),
    ...(action ? { action: { contains: action, mode: 'insensitive' } } : {}),
    ...(outcome ? { outcome } : {}),
    ...(branchId ? { branchId } : {}),
    ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
  };

  const [rows, total] = await Promise.all([
    db.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take, skip,
      include: {
        user: { select: { id: true, name: true, email: true } },
        branch: { select: { id: true, name: true } },
      },
    }),
    db.auditLog.count({ where }),
  ]);

  // Distinct actions in scope (powers the action filter dropdown).
  const actions = await db.auditLog.findMany({
    where: { orgId },
    select: { action: true },
    distinct: ['action'],
    orderBy: { action: 'asc' },
    take: 200,
  });

  return {
    ...listResponse(
      rows.map((r) => {
        let meta: unknown = null;
        if (r.meta) {
          try { meta = JSON.parse(r.meta); } catch { meta = r.meta; }
        }
        return {
          id: r.id,
          action: r.action,
          entityType: r.entityType,
          entityId: r.entityId,
          outcome: r.outcome,
          reason: r.reason,
          meta,
          createdAt: r.createdAt,
          userId: r.user?.id ?? null,
          userName: r.user?.name ?? null,
          userEmail: r.user?.email ?? null,
          branchId: r.branchId,
          branchName: r.branch?.name ?? null,
        };
      }),
      total, page, pageSize,
    ),
    actions: actions.map((a) => a.action),
  };
});
