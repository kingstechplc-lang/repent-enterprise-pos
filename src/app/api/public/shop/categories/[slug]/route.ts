// Repent Enterprise — PUBLIC category detail by slug (no auth, rate-limited).
// Published, active, slug-bearing categories only — 404 for anything else
// (no existence oracle for hidden categories). Returns navigation-safe
// fields only: name, slug, parent, sort order.
// Developed and Powered by KINGSTECH PLC.
import { route, ApiError } from '@/lib/api';
import { getPublicCategoryBySlug, getShopConfig, resolvePublicOrg } from '@/lib/ecommerce/catalog';

export const GET = route(
  { public: true, rateLimit: 'public.shop.read' },
  async (ctx) => {
    const slug = ctx.params.slug ?? '';
    const org = await resolvePublicOrg();
    if (!org) throw new ApiError(404, 'CATEGORY_NOT_FOUND', 'Category not found.');
    const config = await getShopConfig(org.id);
    if (!config.enabled) throw new ApiError(404, 'CATEGORY_NOT_FOUND', 'Category not found.');
    const category = await getPublicCategoryBySlug(org.id, slug);
    if (!category) throw new ApiError(404, 'CATEGORY_NOT_FOUND', 'Category not found.');
    return category;
  }
);
