// Repent Enterprise — manual sync trigger (local installs only).
// POST { }             → run one convergence cycle now (fire-and-forget)
// POST { resetDead: 1 } → reset dead-letter counters and run a cycle
// Developed and Powered by KINGSTECH PLC.
import { route, ApiError, audit } from '@/lib/api';
import { isLocalMode, runCycle, resetDeadLetters } from '@/lib/sync/engine';

export const POST = route({ permission: 'sync.manage' }, async (ctx) => {
  if (!isLocalMode()) {
    throw new ApiError(400, 'NOT_LOCAL', 'Manual sync runs on branch installations (APP_MODE=local), not on the cloud hub.');
  }

  let reset: { outbox: number; deferred: number } | null = null;
  if ((ctx.body as any)?.resetDead) {
    reset = await resetDeadLetters();
  }

  // Fire-and-forget: a full cycle (especially bootstrap) may take minutes.
  // The UI polls /api/sync/status for progress.
  void runCycle();

  await audit({
    orgId: ctx.user.orgId,
    userId: ctx.user.id,
    action: 'sync.manual_run',
    meta: reset ? { resetDead: true, ...reset } : undefined,
  });

  return { started: true, ...(reset ? { resetDead: reset } : {}) };
});
