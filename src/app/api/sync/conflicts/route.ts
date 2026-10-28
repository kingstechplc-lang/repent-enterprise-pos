// Repent Enterprise — offline sync conflicts: pending/resolve register.
// Conflicts arise when an offline cash sale cannot be applied server-side
// (typically oversell against stock that moved while the device was offline).
// The payload is preserved verbatim for review; resolution is audited.
// Developed and Powered by KINGSTECH PLC.
import { Prisma } from '@prisma/client';
import { route, pagination, listResponse } from '@/lib/api';
import { db } from '@/lib/db';

export const GET = route({ permission: 'sync.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const sp = ctx.searchParams;
  const { page, pageSize, take, skip } = pagination(sp, 25);
  const status = sp.get('status')?.trim() ?? '';

  const where: Prisma.SyncConflictWhereInput = {
    orgId,
    ...(status === 'PENDING' || status === 'RESOLVED' ? { status } : {}),
  };

  const [rows, total, pendingCount] = await Promise.all([
    db.syncConflict.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take, skip,
      include: {
        user: { select: { id: true, name: true, email: true } },
        branch: { select: { id: true, name: true } },
        resolver: { select: { id: true, name: true } },
      },
    }),
    db.syncConflict.count({ where }),
    db.syncConflict.count({ where: { orgId, status: 'PENDING' } }),
  ]);

  return {
    ...listResponse(
      rows.map((r) => {
        let payload: unknown = null;
        try { payload = r.payload ? JSON.parse(r.payload) : null; } catch { payload = r.payload; }
        return {
          id: r.id,
          clientRef: r.clientRef,
          reason: r.reason,
          payload,
          status: r.status,
          createdAt: r.createdAt,
          resolvedAt: r.resolvedAt,
          resolution: r.resolution,
          userId: r.user?.id ?? null,
          userName: r.user?.name ?? null,
          branchId: r.branchId,
          branchName: r.branch?.name ?? null,
          resolvedById: r.resolvedBy ?? null,
          resolvedByName: r.resolver?.name ?? null,
        };
      }),
      total, page, pageSize,
    ),
    pendingCount,
  };
});
