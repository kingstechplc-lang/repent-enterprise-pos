# Repent Device Bridge

A tiny [Bun](https://bun.sh) service that runs **on the till** (the branch laptop/desktop) and lets the Repent Enterprise web app print receipts, labels and cash-drawer kicks on **network thermal printers** (Ethernet/WiFi, TCP port 9100).

Browsers cannot open raw TCP sockets. USB printers are covered by the app's WebUSB path, but every printer with a network cable (Xprinter XP-N160, Epson TM-T20iii Ethernet, Rongta, Goojprt…) needs this bridge.

Chrome allows `https` pages (the cloud deployment on Vercel) to call `http://localhost` — the bridge answers the *Private Network Access* preflight, so **the same bridge works for the cloud app and the branch-local app without any configuration**.

## Run it on the till

```bash
# once (Bun installs in seconds): https://bun.sh
cd mini-services/device-bridge
bun run dev          # http://127.0.0.1:9130  (hot reload — for testing)
# or in the background:
bun run start        # same, no hot reload — for daily use
```

The app talks to the bridge at `http://localhost:9130` by default — set the same value once in **Settings → Devices → Local bridge**.

## Endpoints

| Method | Path      | Body                                         | Result |
|--------|-----------|----------------------------------------------|--------|
| GET    | `/health` | —                                            | `{ ok, service, version, requiresToken }` |
| POST   | `/print`  | `{ host, port, data }` (data = base64 ESC/POS) | `{ ok, bytes, host, port }` |
| POST   | `/kick`   | `{ host, port }`                             | fires the cash-drawer pulse |

CORS is open to all origins with `Access-Control-Allow-Private-Network: true` so cloud pages can reach it.

## Security

- Binds to `127.0.0.1` by default — only the till's own browser can use it.
- Set `BRIDGE_TOKEN=your-secret` to require an `x-bridge-token` header on every POST (then enter the same token… actually the app does not send tokens; keep it off on single-user tills or extend both sides if you enable it).
- `BRIDGE_BIND=0.0.0.0` exposes the bridge to the shop LAN (use when several tills share one printer) — **only do this on a trusted shop network**.

## Daily operation

Nothing to babysit: start it once (add to the laptop's startup items). If receipts stop printing, open **Settings → Devices → Check bridge** — the app reports exactly what is wrong (bridge down vs. printer unreachable).

See `docs/PERIPHERALS.md` in the main repository for the full device guide.
