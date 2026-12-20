// Repent Enterprise — sync infrastructure installer (administrator).
// Applies the idempotent sync schema DDL + change-capture triggers on THIS
// installation's database. On the cloud hub this is run once from
// Administration → Offline & Sync after deploying the replication release; on
// a branch laptop it runs automatically at every boot.
// Developed and Powered by KINGSTECH PLC.
import { route, audit } from '@/lib/api';
import { ensureSyncInfrastructure } from '@/lib/sync/triggers';
import { isLocalMode } from '@/lib/sync/engine';

export const POST = route({ permission: 'sync.manage' }, async (ctx) => {
  const role = isLocalMode() ? 'local' : 'cloud';
  const statements = await ensureSyncInfrastructure(role);

  await audit({
    orgId: ctx.user.orgId,
    userId: ctx.user.id,
    action: 'sync.infrastructure_installed',
    meta: { role, statements },
  });

  return { ok: true, role, statements };
});
