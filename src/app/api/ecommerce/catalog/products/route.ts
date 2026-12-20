// Repent Enterprise — admin catalog list (ecommerce.catalog.view).
// Products with their online publish state — groundwork for the Stage 2
// publishing UI. Operational cost/stock stay in the products module.
// Developed and Powered by KINGSTECH PLC.
import { route, pagination } from '@/lib/api';
import { listAdminCatalog, getShopConfig } from '@/lib/ecommerce/catalog';

export const GET = route({ permission: 'ecommerce.catalog.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const { page, pageSize } = pagination(ctx.searchParams, 25);
  const [catalog, config] = await Promise.all([
    listAdminCatalog(orgId, ctx.searchParams.get('q') ?? undefined, page, pageSize),
    getShopConfig(orgId),
  ]);
  return { ...catalog, shopEnabled: config.enabled };
});
