// Repent Enterprise — PUBLIC shop catalog (no auth, rate-limited).
// Published, active products only. Public projection: slug, name, brand,
// unit, server-computed price (integer pesewas), description, image URL,
// featured flag, category names and an availability BOOLEAN — never costs,
// suppliers, reorder levels or stock quantities.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate } from '@/lib/api';
import { getShopConfig, listPublicProducts, resolvePublicOrg } from '@/lib/ecommerce/catalog';

const querySchema = z.object({
  q: z.string().trim().max(120).optional(),
  categoryId: z.string().trim().max(64).optional(),
  featured: z.enum(['true', 'false']).optional(),
  sort: z.enum(['featured', 'name', 'price-asc', 'price-desc']).optional(),
  // Task 54 — the recently-viewed rail batch: explicit slugs, comma-separated
  // (max 20; validated + de-duplicated server-side, order preserved).
  slugs: z.string().trim().max(400).optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
  pageSize: z.coerce.number().int().min(1).max(60).optional(),
});

export const GET = route({ public: true, rateLimit: 'public.shop.read' }, async (ctx) => {
  const input = validate(querySchema, Object.fromEntries(ctx.searchParams.entries()));
  const org = await resolvePublicOrg();
  if (!org) return { items: [], total: 0, page: 1, pageSize: 12 };
  const config = await getShopConfig(org.id);
  if (!config.enabled) return { items: [], total: 0, page: 1, pageSize: 12 };

  return listPublicProducts(org.id, {
    q: input.q,
    categoryId: input.categoryId,
    featured: input.featured === 'true',
    sort: input.sort ?? 'featured',
    ...(input.slugs ? { slugs: input.slugs.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 20) } : {}),
    page: input.page ?? 1,
    pageSize: input.pageSize ?? 12,
  });
});
