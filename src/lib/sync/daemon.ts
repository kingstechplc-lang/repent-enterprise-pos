// Repent Enterprise — local sync daemon: drives convergence cycles on an
// interval inside the branch's Next.js server process (started from
// src/instrumentation.ts when APP_MODE=local). Single-flight by design —
// manual "Sync now" triggers and the interval never overlap.
// Developed and Powered by KINGSTECH PLC.
import { getSyncConfig, runCycle, isLocalMode } from './engine';

let timer: ReturnType<typeof setInterval> | null = null;
let current: Promise<unknown> | null = null;

/** Starts the daemon exactly once per process. No-op on cloud installs. */
export function startSyncDaemon(): boolean {
  if (!isLocalMode()) return false;
  const cfg = getSyncConfig();
  if (!cfg) {
    console.log('[sync] local mode without hub credentials — running standalone (no replication)');
    return false;
  }
  if (timer) return true;

  const kick = () => {
    if (current) return; // single-flight: interval + manual triggers share one lane
    current = runCycle().finally(() => {
      current = null;
    });
  };

  timer = setInterval(kick, cfg.intervalMs);
  // Kick immediately on boot — a freshly started till converges right away.
  kick();
  console.log(`[sync] daemon started — hub ${cfg.cloudUrl}, interval ${Math.round(cfg.intervalMs / 1000)}s, device ${cfg.deviceId}`);
  return true;
}

export function stopSyncDaemon(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
    console.log('[sync] daemon stopped');
  }
}

export function isDaemonRunning(): boolean {
  return timer !== null;
}
