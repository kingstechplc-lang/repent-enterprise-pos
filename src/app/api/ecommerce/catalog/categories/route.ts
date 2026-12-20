// Repent Enterprise — admin category list with publish state
// (ecommerce.catalog.view). Groundwork for the Stage 2 publishing UI.
// Developed and Powered by KINGSTECH PLC.
import { route } from '@/lib/api';
import { listAdminCategories } from '@/lib/ecommerce/catalog';

export const GET = route({ permission: 'ecommerce.catalog.view' }, async (ctx) => {
  return { items: await listAdminCategories(ctx.user.orgId!) };
});
