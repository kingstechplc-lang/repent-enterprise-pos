// Repent Enterprise — image storage status: the admin-facing report of every
// provider (configuration, required variables, cost notes), the ACTIVE
// provider and honest usage numbers from the ImageAsset ledger.
// Developed and Powered by KINGSTECH PLC.
import { route } from '@/lib/api';
import { db } from '@/lib/db';
import { allProviders, getActiveProviderKey, providerStatus, IMAGE_UPLOAD_LIMITS } from '@/lib/images';

export const GET = route({ permission: 'products.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;

  const [activeProvider, grouped, total] = await Promise.all([
    getActiveProviderKey(orgId),
    db.imageAsset.groupBy({
      by: ['provider'],
      where: { orgId },
      _count: { _all: true },
      _sum: { size: true },
    }),
    db.imageAsset.count({ where: { orgId } }),
  ]);

  const usage: Record<string, { count: number; bytes: number }> = {};
  for (const g of grouped) {
    usage[g.provider] = { count: g._count._all, bytes: g._sum.size ?? 0 };
  }

  return {
    activeProvider,
    providers: allProviders().map(providerStatus),
    usage: {
      totalAssets: total,
      totalBytes: Object.values(usage).reduce((s, u) => s + u.bytes, 0),
      byProvider: usage,
    },
    limits: {
      maxBytes: IMAGE_UPLOAD_LIMITS.maxBytes,
      allowedMimes: [...IMAGE_UPLOAD_LIMITS.allowedMimes],
    },
  };
});
