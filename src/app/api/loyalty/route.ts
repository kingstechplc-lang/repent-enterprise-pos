// Repent Enterprise — loyalty programme configuration and liability totals.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, audit } from '@/lib/api';
import { db } from '@/lib/db';

interface LoyaltyConfig {
  enabled: boolean;
  earnPointsPerCedi: number;
  pointValueMinor: number;
  minRedeemPoints: number;
  signupBonus: number;
}

const DEFAULT_CONFIG: LoyaltyConfig = {
  enabled: false,
  earnPointsPerCedi: 1,
  pointValueMinor: 5,
  minRedeemPoints: 100,
  signupBonus: 0,
};

interface SettingReader {
  setting: { findUnique: (a: { where: { orgId_key: { orgId: string; key: string } } }) => Promise<{ value: string } | null> };
}

async function getLoyaltyConfig(tx: SettingReader, orgId: string): Promise<LoyaltyConfig> {
  const row = await tx.setting.findUnique({ where: { orgId_key: { orgId, key: 'loyalty' } } });
  if (!row) return { ...DEFAULT_CONFIG };
  try {
    const parsed = JSON.parse(row.value) as Partial<LoyaltyConfig>;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_CONFIG.enabled,
      earnPointsPerCedi: Number.isFinite(parsed.earnPointsPerCedi) ? Number(parsed.earnPointsPerCedi) : DEFAULT_CONFIG.earnPointsPerCedi,
      pointValueMinor: Number.isFinite(parsed.pointValueMinor) ? Number(parsed.pointValueMinor) : DEFAULT_CONFIG.pointValueMinor,
      minRedeemPoints: Number.isFinite(parsed.minRedeemPoints) ? Number(parsed.minRedeemPoints) : DEFAULT_CONFIG.minRedeemPoints,
      signupBonus: Number.isFinite(parsed.signupBonus) ? Number(parsed.signupBonus) : DEFAULT_CONFIG.signupBonus,
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

async function totals(orgId: string, config: LoyaltyConfig) {
  const agg = await db.loyaltyAccount.aggregate({ _count: true, _sum: { pointsBalance: true } });
  const accounts = agg._count;
  const pointsOutstanding = agg._sum.pointsBalance ?? 0;
  return {
    accounts,
    pointsOutstanding,
    liabilityValueMinor: pointsOutstanding * config.pointValueMinor,
  };
}

export const GET = route({ permission: 'customers.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const config = await getLoyaltyConfig(db, orgId);
  return { config, totals: await totals(orgId, config) };
});

const patchSchema = z.object({
  enabled: z.boolean().optional(),
  earnPointsPerCedi: z.number().int().min(0, 'Earn rate cannot be negative').max(100000).optional(),
  pointValueMinor: z.number().int().min(0, 'Point value cannot be negative').max(100000).optional(),
  minRedeemPoints: z.number().int().min(0, 'Minimum redemption cannot be negative').max(1000000).optional(),
});

export const PATCH = route({ permission: 'loyalty.manage' }, async (ctx) => {
  const input = validate(patchSchema, ctx.body);
  const orgId = ctx.user.orgId!;

  const current = await getLoyaltyConfig(db, orgId);
  const next: LoyaltyConfig = {
    ...current,
    ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
    ...(input.earnPointsPerCedi !== undefined ? { earnPointsPerCedi: input.earnPointsPerCedi } : {}),
    ...(input.pointValueMinor !== undefined ? { pointValueMinor: input.pointValueMinor } : {}),
    ...(input.minRedeemPoints !== undefined ? { minRedeemPoints: input.minRedeemPoints } : {}),
  };

  await db.setting.upsert({
    where: { orgId_key: { orgId, key: 'loyalty' } },
    create: { orgId, key: 'loyalty', value: JSON.stringify(next) },
    update: { value: JSON.stringify(next) },
  });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'loyalty.config_changed',
    entityType: 'Setting',
    entityId: 'loyalty',
    meta: { old: current, new: next },
  });

  return { config: next, totals: await totals(orgId, next) };
});
