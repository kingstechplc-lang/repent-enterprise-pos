// Repent Enterprise — Next.js instrumentation hook.
// On a LOCAL deployment (APP_MODE=local) this installs the change-capture
// triggers once and starts the sync daemon, so a branch laptop converges with
// the cloud hub from the moment it boots. Cloud installs are untouched.
// Developed and Powered by KINGSTECH PLC.
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.APP_MODE !== 'local') return;
  try {
    const { ensureSyncInfrastructure } = await import('./lib/sync/triggers');
    const { startSyncDaemon } = await import('./lib/sync/daemon');
    const statements = await ensureSyncInfrastructure('local');
    console.log(`[sync] local change-capture ready (${statements} idempotent statements)`);
    startSyncDaemon();
  } catch (e) {
    console.error('[sync] failed to initialize local sync:', e);
  }
}
