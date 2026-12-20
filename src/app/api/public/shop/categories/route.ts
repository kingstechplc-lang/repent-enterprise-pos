// Repent Enterprise — PUBLIC shop categories (no auth, rate-limited).
// Published categories only — navigation visibility. Contains no stock,
// cost or supplier data by construction.
// Developed and Powered by KINGSTECH PLC.
import { route } from '@/lib/api';
import { getShopConfig, listPublicCategories, resolvePublicOrg } from '@/lib/ecommerce/catalog';

export const GET = route({ public: true, rateLimit: 'public.shop.read' }, async () => {
  const org = await resolvePublicOrg();
  if (!org) return { items: [] };
  const config = await getShopConfig(org.id);
  if (!config.enabled) return { items: [] };
  return { items: await listPublicCategories(org.id) };
});
