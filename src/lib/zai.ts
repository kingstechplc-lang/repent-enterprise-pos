// Repent Enterprise — z-ai SDK serverless bootstrap.
// The z-ai-web-dev-sdk loads a .z-ai-config FILE from cwd → $HOME → /etc.
// Serverless hosts (Vercel) ship no such file and mount a read-only
// filesystem except /tmp — so we materialise the config from the
// ZAI_CONFIG_JSON environment variable into /tmp and point $HOME there.
// No-op wherever a config file already exists (this sandbox, local dev).
// Developed and Powered by KINGTECH PLC.
import fs from 'fs';
import os from 'os';
import path from 'path';

let ensured = false;

export function ensureZaiConfig(): void {
  if (ensured) return;
  ensured = true;
  try {
    const candidates = [
      path.join(process.cwd(), '.z-ai-config'),
      path.join(os.homedir(), '.z-ai-config'),
      '/etc/.z-ai-config',
    ];
    if (candidates.some((p) => fs.existsSync(p))) return; // already configured
    const json = process.env.ZAI_CONFIG_JSON;
    if (!json) return; // nothing to materialise; ZAI.create() will throw its honest error
    fs.writeFileSync('/tmp/.z-ai-config', json, 'utf-8');
    process.env.HOME = '/tmp'; // SDK resolves os.homedir() at load time
  } catch (err) {
    console.error('[zai] config bootstrap failed:', (err as Error)?.message ?? err);
  }
}
