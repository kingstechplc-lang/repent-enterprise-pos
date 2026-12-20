// Repent Enterprise — sync status (public, safe). Reports whether this
// installation is the cloud hub or a local branch replica, and for local
// installs the replication state: bootstrap progress, pending outbox, deferred
// and dead-lettered counts, last sync times. No business data is exposed — the
// login screen uses this to show "syncing from HQ" before first login works.
// Developed and Powered by KINGSTECH PLC.
import { ok, fail } from '@/lib/api';
import { getSyncStatus } from '@/lib/sync/engine';

export async function GET() {
  try {
    const status = await getSyncStatus();
    return ok(status);
  } catch (err) {
    console.error('[sync/status]', err);
    return fail(500, 'SYNC_STATUS_FAILED', 'Could not read sync status.');
  }
}
