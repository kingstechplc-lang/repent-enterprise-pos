// Repent Enterprise — Mother & Baby journey report: stage counts, enrollment
// and opt-out totals, and a paginated enrolled-customer list. Sensitive fields
// (baby name, EDD, DOB, gender) are excluded from the list unless the caller
// holds customer_sensitive_data.view — every such access is audited.
// Developed and Powered by KINGSTECH PLC.
import { route, audit, pagination, listResponse, ApiError } from '@/lib/api';
import { db } from '@/lib/db';
import { hasPermission } from '@/lib/permissions';
import { JOURNEY_STAGES } from '@/lib/types';

export const GET = route({ permission: 'customers.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const sensitiveOk = hasPermission(ctx.user.permissions, ctx.user.isSuperAdmin, 'customer_sensitive_data.view');
  const { page, pageSize, take, skip } = pagination(ctx.searchParams);
  const q = ctx.searchParams.get('q')?.trim() ?? '';
  const stage = ctx.searchParams.get('stage') ?? '';

  // ---- aggregate report ----
  const [enrolled, optedOut, stageCounts, journeyCustomers] = await Promise.all([
    db.customerJourney.count(),
    db.customerJourney.count({ where: { optedOut: true } }),
    db.customerJourney.groupBy({ by: ['stage'], _count: true }),
    db.customerJourney.findMany({ select: { customerId: true } }),
  ]);

  const byStage: Record<string, number> = {};
  for (const s of JOURNEY_STAGES) byStage[s] = 0;
  for (const row of stageCounts) byStage[row.stage] = row._count;

  // "Active" = enrolled customers who purchased within the last 90 days.
  const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
  const journeyCustomerIds = journeyCustomers.map((j) => j.customerId);
  const recentBuyers = await db.sale.groupBy({
    by: ['customerId'],
    where: {
      customerId: { in: journeyCustomerIds },
      createdAt: { gte: cutoff },
      status: { notIn: ['VOID', 'PENDING_PAYMENT', 'CANCELLED'] },
    },
  });
  const activeLast90Days = recentBuyers.length;

  // ---- enrolled customer list ----
  const where = {
    customer: {
      orgId,
      ...(q ? { OR: [
        { name: { contains: q, mode: 'insensitive' } },
        { code: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q, mode: 'insensitive' } },
      ] } : {}),
    },
    ...((JOURNEY_STAGES as readonly string[]).includes(stage) ? { stage } : {}),
  };

  const [total, journeys] = await Promise.all([
    db.customerJourney.count({ where }),
    db.customerJourney.findMany({
      where,
      orderBy: { enrolledAt: 'desc' },
      skip,
      take,
      include: { customer: { select: { id: true, code: true, name: true, phone: true, isActive: true } } },
    }),
  ]);

  // Last purchase date for the current page's customers.
  const pageIds = journeys.map((j) => j.customerId);
  const lastPurchase = pageIds.length
    ? await db.sale.groupBy({
        by: ['customerId'],
        where: { customerId: { in: pageIds }, status: { notIn: ['VOID', 'PENDING_PAYMENT', 'CANCELLED'] } },
        _max: { createdAt: true },
      })
    : [];
  const lastPurchaseMap = new Map(lastPurchase.map((r) => [r.customerId!, r._max.createdAt]));

  const items = journeys.map((j) => ({
    id: j.id,
    customerId: j.customer.id,
    code: j.customer.code,
    name: j.customer.name,
    phone: j.customer.phone,
    isActive: j.customer.isActive,
    stage: j.stage,
    optedOut: j.optedOut,
    enrolledAt: j.enrolledAt,
    lastPurchaseAt: lastPurchaseMap.get(j.customerId) ?? null,
    // Sensitive fields only for authorized viewers.
    expectedDeliveryDate: sensitiveOk ? j.expectedDeliveryDate : null,
    babyName: sensitiveOk ? j.babyName : null,
    babyDob: sensitiveOk ? j.babyDob : null,
    babyGender: sensitiveOk ? j.babyGender : null,
  }));

  if (sensitiveOk && items.length > 0) {
    await audit({
      orgId,
      userId: ctx.user.id,
      action: 'sensitive_data.accessed',
      entityType: 'CustomerJourney',
      meta: { context: 'journeys_report', customers: items.length, stage: stage || 'all' },
    });
  }

  return {
    ...listResponse(items, total, page, pageSize),
    report: {
      enrolled,
      optedOut,
      optOutRate: enrolled > 0 ? Math.round((optedOut / enrolled) * 1000) / 10 : 0,
      activeLast90Days,
      byStage,
    },
    canViewSensitive: sensitiveOk,
  };
});
