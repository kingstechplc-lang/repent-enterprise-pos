// Repent Enterprise — Device Bridge.
// Developed and Powered by KINGSTECH PLC.
//
// A tiny local service that runs ON THE TILL (laptop/desktop) and forwards
// raw ESC/POS bytes from the browser to thermal printers over the network
// (TCP 9100 — the standard "jetdirect/raw" port every Ethernet/WiFi thermal
// printer speaks: Xprinter, Epson TM-T20iii Ethernet, Rongta, Goojprt…).
//
// Why a bridge at all? Browsers cannot open raw TCP sockets; WebUSB covers
// USB-cabled printers, but network printers need this helper. Chrome allows
// https pages (the cloud deployment) to call http://localhost — the bridge
// answers the Private Network Access preflight so it works unchanged from
// BOTH the cloud app and a branch-local app.
//
// Run:            bun run dev            (port 9130, hot reload)
// Env:            BRIDGE_TOKEN=secret    require x-bridge-token header
//                 BRIDGE_BIND=0.0.0.0    expose to the shop LAN (default 127.0.0.1)
//
// Endpoints:      GET  /health           { ok, service, version }
//                 POST /print            { host, port, data(base64) } → { ok, bytes }
//                 POST /kick             { host, port } → drawer kick pulse

const PORT = 9130;
const VERSION = '1.0.0';
const TOKEN = process.env.BRIDGE_TOKEN ?? '';
const BIND = process.env.BRIDGE_BIND ?? '127.0.0.1';
const MAX_PAYLOAD = 2 * 1024 * 1024; // 2 MB — receipts are a few KB

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type, x-bridge-token',
  // Chrome's Private Network Access: lets the https cloud app call this
  // localhost service (public→local requests send a preflight).
  'access-control-allow-private-network': 'true',
  'access-control-max-age': '600',
};

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...CORS, ...extra },
  });
}

// ---------------------------------------------------------------------------
// Raw TCP write to a printer
// ---------------------------------------------------------------------------

async function sendToPrinter(host: string, port: number, bytes: Uint8Array, timeoutMs: number): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    let settled = false;
    let socket: import('bun').Socket | null = null;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(() => {
      finish(() => {
        try { socket?.end(); } catch { /* already gone */ }
        reject(new Error(`Printer ${host}:${port} did not accept the job within ${timeoutMs} ms — check it is powered on and idle.`));
      });
    }, timeoutMs);

    Bun.connect({
      hostname: host,
      port,
      socket: {
        open(s) {
          socket = s;
          s.write(bytes);
          s.end();
        },
        data() { /* printers rarely ack; arrival on close is enough */ },
        close() {
          finish(() => resolve(bytes.length));
        },
        error(_s, err) {
          finish(() => reject(new Error(`Printer ${host}:${port} dropped the connection: ${err?.message ?? err}`)));
        },
      },
    }).catch((err: unknown) => {
      finish(() => reject(new Error(`Cannot reach printer ${host}:${port} — check the IP/port and that the printer is on the network. (${(err as Error)?.message ?? err})`)));
    });
  });
}

// ---------------------------------------------------------------------------
// HTTP service
// ---------------------------------------------------------------------------

const server = Bun.serve({
  port: PORT,
  hostname: BIND,
  async fetch(req) {
    const url = new URL(req.url);

    // CORS preflight (includes the Private Network Access handshake).
    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS });
    }

    // Optional shared-secret: when BRIDGE_TOKEN is set, every POST must carry it.
    if (TOKEN && req.method === 'POST' && req.headers.get('x-bridge-token') !== TOKEN) {
      return json({ ok: false, error: 'Invalid or missing x-bridge-token header.' }, 401);
    }

    if (req.method === 'GET' && url.pathname === '/health') {
      return json({ ok: true, service: 'repent-device-bridge', version: VERSION, requiresToken: !!TOKEN });
    }

    if (req.method === 'POST' && (url.pathname === '/print' || url.pathname === '/kick')) {
      let body: { host?: unknown; port?: unknown; data?: unknown; timeoutMs?: unknown };
      try {
        body = await req.json();
      } catch {
        return json({ ok: false, error: 'Body must be JSON.' }, 400);
      }

      const host = typeof body.host === 'string' && body.host.trim() ? body.host.trim() : '127.0.0.1';
      const port = Math.trunc(Number(body.port) || 9100);
      if (port < 1 || port > 65535) return json({ ok: false, error: `Invalid printer port "${body.port}".` }, 400);
      if (!/^[\w.\-:]+$/.test(host)) return json({ ok: false, error: `Invalid printer host "${host}".` }, 400);

      // /kick fires the cash-drawer pulse (ESC p m t1 t2) — no payload needed.
      const data = url.pathname === '/kick'
        ? Uint8Array.of(0x1b, 0x70, 0x00, 25, 250)
        : (() => {
            const b64 = typeof body.data === 'string' ? body.data : '';
            if (!b64) return null;
            const bytes = Buffer.from(b64, 'base64');
            if (bytes.length === 0) return null;
            if (bytes.length > MAX_PAYLOAD) return null;
            return new Uint8Array(bytes);
          })();
      if (!data) return json({ ok: false, error: url.pathname === '/kick' ? 'Drawer kick payload error.' : 'Missing or invalid base64 "data".' }, 400);

      const timeoutMs = Math.min(60_000, Math.max(1_000, Math.trunc(Number(body.timeoutMs) || 10_000)));
      try {
        const bytes = await sendToPrinter(host, port, data, timeoutMs);
        return json({ ok: true, bytes, host, port });
      } catch (err) {
        return json({ ok: false, error: (err as Error).message }, 502);
      }
    }

    return json({ ok: false, error: 'Not found. Use GET /health, POST /print, POST /kick.' }, 404);
  },
});

console.log(`[repent-device-bridge] v${VERSION} listening on http://${BIND}:${PORT}`);
console.log(`[repent-device-bridge] forwarding to printers on TCP 9100 by default; token auth ${TOKEN ? 'ON' : 'off'}`);

export default server;
