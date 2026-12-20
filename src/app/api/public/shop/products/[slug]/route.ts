// Repent Enterprise — PUBLIC product detail by slug (no auth, rate-limited).
// Same public projection as the catalog list; 404 for anything unpublished,
// unknown or inactive (enumeration-safe: no existence oracle).
// Developed and Powered by KINGSTECH PLC.
import { route, ApiError } from '@/lib/api';
import { getPublicProductBySlug, getShopConfig, resolvePublicOrg } from '@/lib/ecommerce/catalog';

export const GET = route(
  { public: true, rateLimit: 'public.shop.read' },
  async (ctx) => {
    const slug = ctx.params.slug ?? '';
    const org = await resolvePublicOrg();
    if (!org) throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
    const config = await getShopConfig(org.id);
    if (!config.enabled) throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
    const product = await getPublicProductBySlug(org.id, slug);
    if (!product) throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
    return product;
  }
);
