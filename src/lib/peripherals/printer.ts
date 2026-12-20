// Repent Enterprise — peripheral transport layer: how raw print jobs reach a
// physical thermal printer from any deployment.
// Developed and Powered by KINGSTECH PLC.
//
// Three transports, covering local AND cloud deployments:
//   1. browser  — the system print dialog (works on every device and OS; the
//                 receipt is styled HTML). Default, zero setup.
//   2. webusb   — direct USB (ESC/POS) via the WebUSB API. Chrome/Edge on
//                 desktop; requires HTTPS or localhost — both production
//                 (Vercel) and branch laptops qualify.
//   3. bridge   — the Repent Device Bridge (mini-services/device-bridge), a
//                 tiny local service that forwards raw bytes to NETWORK
//                 printers (TCP 9100 — Ethernet/WiFi thermal printers, the
//                 standard shop setup). Chrome permits https pages to call
//                 http://localhost; the bridge answers the Private Network
//                 Access preflight so cloud deployments work unchanged.
//
// Configuration is per-terminal (each till has its own attached devices) and
// therefore lives in localStorage, synced across components in this tab via a
// custom event and across tabs via the storage event.

'use client';

import { useCallback, useSyncExternalStore } from 'react';
import {
  buildLabelBytes, buildReceiptBytes, buildTestSlipBytes, bytesToBase64,
  charsForPaper, type LabelOptions, type LabelPrintData, type PaperWidth,
  type ReceiptOptions, type ReceiptPrintData,
} from './escpos';
import { escapeHtml } from './escape-html';

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export type PrintMethod = 'browser' | 'webusb' | 'bridge';

export interface PrinterConfig {
  method: PrintMethod;
  paper: PaperWidth;
  autoPrint: boolean;        // fire the printer automatically when a sale completes
  autoCut: boolean;          // ESC/POS auto-cutter (raw transports)
  openDrawerOnCash: boolean; // kick the drawer after a cash-containing sale (raw transports)
  bridgeUrl: string;         // where the Repent Device Bridge listens
  bridgeHost: string;        // network printer IP/hostname (empty = printer on the bridge machine)
  bridgePort: number;        // printer TCP port (9100 = raw jetdirect standard)
}

export const DEFAULT_BRIDGE_URL = 'http://localhost:9130';

export const DEFAULT_PRINTER_CONFIG: PrinterConfig = {
  method: 'browser',
  paper: 80,
  autoPrint: true,
  autoCut: true,
  openDrawerOnCash: true,
  bridgeUrl: DEFAULT_BRIDGE_URL,
  bridgeHost: '',
  bridgePort: 9100,
};

const STORAGE_KEY = 'repent.peripherals.printer.v1';
const CHANGE_EVENT = 'repent:printer-config';

// Snapshot cache so useSyncExternalStore sees a stable identity between
// renders (a fresh object every call would loop React's snapshot check).
let cachedCfg: PrinterConfig | null = null;
let cachedRaw: string | null = null;

export function loadPrinterConfig(): PrinterConfig {
  if (typeof window === 'undefined') return DEFAULT_PRINTER_CONFIG;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY) ?? '';
    if (cachedCfg && raw === cachedRaw) return cachedCfg;
    const parsed = raw ? (JSON.parse(raw) as Partial<PrinterConfig>) : {};
    cachedCfg = {
      ...DEFAULT_PRINTER_CONFIG,
      ...parsed,
      paper: parsed.paper === 58 ? 58 : 80,
      bridgePort: Number(parsed.bridgePort) || 9100,
    };
    cachedRaw = raw;
    return cachedCfg;
  } catch {
    return DEFAULT_PRINTER_CONFIG;
  }
}

export function savePrinterConfig(cfg: PrinterConfig): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  cachedCfg = cfg;
  cachedRaw = JSON.stringify(cfg);
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: cfg }));
}

function subscribePrinterConfig(callback: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, callback);
  window.addEventListener('storage', callback);
  return () => {
    window.removeEventListener(CHANGE_EVENT, callback);
    window.removeEventListener('storage', callback);
  };
}

/** React hook: live config that updates when any component saves it. */
export function usePrinterConfig(): [PrinterConfig, (cfg: PrinterConfig) => void] {
  const cfg = useSyncExternalStore(subscribePrinterConfig, loadPrinterConfig, () => DEFAULT_PRINTER_CONFIG);
  const update = useCallback((next: PrinterConfig) => {
    savePrinterConfig(next);
  }, []);
  return [cfg, update];
}

// ---------------------------------------------------------------------------
// Result type — every transport failure becomes an actionable sentence
// ---------------------------------------------------------------------------

export type TransportResult = { ok: true; via: 'webusb' | 'bridge'; detail?: string } | { ok: false; error: string };

// ---------------------------------------------------------------------------
// WebUSB minimal type surface (lib.dom does not ship WebUSB types)
// ---------------------------------------------------------------------------

interface USBEndpointLike { direction: 'in' | 'out'; endpointNumber: number }
interface USBAlternateLike { interfaceClass: number; endpoints: USBEndpointLike[] }
interface USBInterfaceLike { interfaceNumber: number; alternates: USBAlternateLike[] }
interface USBConfigurationLike { interfaces: USBInterfaceLike[] }
interface USBDeviceLike {
  productName?: string;
  vendorId: number;
  productId: number;
  configurations?: USBConfigurationLike[];
  configuration: USBConfigurationLike | null;
  open(): Promise<void>;
  selectConfiguration(configurationValue: number): Promise<void>;
  claimInterface(interfaceNumber: number): Promise<void>;
  transferOut(endpointNumber: number, data: Uint8Array): Promise<unknown>;
  close(): Promise<void>;
}
interface USBLike {
  getDevices(): Promise<USBDeviceLike[]>;
  requestDevice(options: { filters: unknown[] }): Promise<USBDeviceLike>;
}

// ---------------------------------------------------------------------------
// Transport 1 — WebUSB (direct USB cable)
// ---------------------------------------------------------------------------

function isPrinterInterface(cls: number): boolean {
  return cls === 0x07 /* printer */ || cls === 0xff /* vendor-specific (Epson/Xprinter) */ || cls === 0x0a /* CDC data */;
}

async function webusbSend(bytes: Uint8Array): Promise<TransportResult> {
  const nav = navigator as Navigator & { usb?: USBLike };
  if (!nav.usb) {
    return {
      ok: false,
      error: 'This browser cannot talk to USB printers. Use Chrome or Edge on this till, or switch to the Local bridge / Browser print method.',
    };
  }
  let device: USBDeviceLike | undefined;
  try {
    // Previously-granted printers reconnect without a picker.
    const granted = await nav.usb.getDevices();
    device = granted.find((d) => d.configurations?.some((c) => c.interfaces?.some((i) => isPrinterInterface(i.alternates[0]?.interfaceClass ?? -1)))) ?? granted[0];
    if (!device) {
      device = await nav.usb.requestDevice({ filters: [] }); // needs the click gesture
    }
  } catch (err) {
    const name = (err as DOMException)?.name ?? '';
    if (name === 'NotFoundError') return { ok: false, error: 'No USB printer was selected. Plug the printer in and try again.' };
    if (name === 'SecurityError') return { ok: false, error: 'The browser blocked USB access. Open this page over HTTPS or localhost and try again.' };
    return { ok: false, error: `USB device selection failed: ${(err as Error).message}` };
  }

  try {
    await device.open();
    if (device.configuration === null) await device.selectConfiguration(1);
    for (const iface of device.configuration?.interfaces ?? []) {
      const alt = iface.alternates[0];
      if (!alt || !isPrinterInterface(alt.interfaceClass)) continue;
      await device.claimInterface(iface.interfaceNumber);
      const ep = alt.endpoints.find((x) => x.direction === 'out');
      if (!ep) continue;
      await device.transferOut(ep.endpointNumber, bytes);
      try { await device.close(); } catch { /* some printers hold the port */ }
      return { ok: true, via: 'webusb', detail: `${device.productName ?? 'USB printer'} (${device.vendorId.toString(16)}:${device.productId.toString(16)})` };
    }
    return { ok: false, error: `"${device.productName ?? 'the selected device'}" has no printable interface — is it a thermal printer?` };
  } catch (err) {
    return {
      ok: false,
      error: `Could not print over USB (${(err as Error).message}). Close other programs using the printer and retry — or use the Local bridge method.`,
    };
  }
}

// ---------------------------------------------------------------------------
// Transport 2 — Repent Device Bridge (network printers, TCP 9100)
// ---------------------------------------------------------------------------

async function bridgeFetch(path: string, body: unknown, timeoutMs = 10_000): Promise<any> {
  const cfg = loadPrinterConfig();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${cfg.bridgeUrl.replace(/\/$/, '')}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) throw new Error(json?.error || `Bridge responded ${res.status}`);
    return json;
  } finally {
    clearTimeout(timer);
  }
}

async function bridgeSend(bytes: Uint8Array): Promise<TransportResult> {
  const cfg = loadPrinterConfig();
  try {
    const json = await bridgeFetch('/print', {
      host: cfg.bridgeHost || '127.0.0.1',
      port: cfg.bridgePort,
      data: bytesToBase64(bytes),
    });
    return { ok: true, via: 'bridge', detail: `${cfg.bridgeHost || '127.0.0.1'}:${cfg.bridgePort} — ${json.bytes ?? bytes.length} bytes` };
  } catch (err) {
    const msg = (err as Error).message || '';
    if (msg.includes('Failed to fetch') || msg.includes('aborted') || msg.includes('NetworkError') || msg.includes('network')) {
      return {
        ok: false,
        error: `Device Bridge not reachable at ${cfg.bridgeUrl}. Start it on this till (see docs/PERIPHERALS.md — “Local bridge”), then retry.`,
      };
    }
    return { ok: false, error: `Bridge print failed: ${msg}` };
  }
}

/** Quick connectivity probe used by the settings page. */
export async function bridgeHealth(): Promise<{ ok: boolean; detail: string }> {
  const cfg = loadPrinterConfig();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(`${cfg.bridgeUrl.replace(/\/$/, '')}/health`, { signal: controller.signal });
    clearTimeout(timer);
    const json = await res.json();
    return { ok: !!json?.ok, detail: json?.ok ? `Bridge online (v${json.version ?? '?'}), forwarding to ${cfg.bridgeHost || '127.0.0.1'}:${cfg.bridgePort}` : 'Bridge answered but reported unhealthy.' };
  } catch {
    return { ok: false, detail: `No bridge at ${cfg.bridgeUrl}. Run “bun run dev” inside mini-services/device-bridge on this till (or leave the method on Browser print).` };
  }
}

// ---------------------------------------------------------------------------
// Raw dispatch + document senders
// ---------------------------------------------------------------------------

/** Send raw ESC/POS bytes over the configured raw transport. */
export async function sendRaw(bytes: Uint8Array, method?: PrintMethod): Promise<TransportResult> {
  const m = method ?? loadPrinterConfig().method;
  if (m === 'webusb') return webusbSend(bytes);
  if (m === 'bridge') return bridgeSend(bytes);
  return { ok: false, error: 'Browser print has no raw mode — switch the printer method to USB or Local bridge in Settings → Devices.' };
}

export interface PrintOutcome { ok: boolean; message: string }

/** Print a completed sale over the configured raw transport. */
export async function printReceiptRaw(sale: ReceiptPrintData, cfg: PrinterConfig, currencySymbol?: string): Promise<PrintOutcome> {
  if (cfg.method === 'browser') return { ok: false, message: 'Browser print method — use the on-screen receipt’s Print button.' };
  const opts: ReceiptOptions = { paper: cfg.paper, currencySymbol, autoCut: cfg.autoCut };
  const res = await sendRaw(buildReceiptBytes(sale, opts), cfg.method);
  return res.ok
    ? { ok: true, message: `Receipt sent to ${cfg.method === 'webusb' ? 'USB printer' : `network printer ${cfg.bridgeHost || '127.0.0.1'}:${cfg.bridgePort}`}.` }
    : { ok: false, message: res.error };
}

/** Kick the cash drawer (requires a raw transport; drawers are cabled to the printer). */
export async function kickCashDrawer(cfg: PrinterConfig): Promise<PrintOutcome> {
  if (cfg.method === 'browser') return { ok: false, message: 'The cash drawer opens through the thermal printer — switch to USB or Local bridge in Settings → Devices.' };
  const bytes = new Uint8Array([0x1b, 0x70, 0x00, 25, 250]);
  const res = await sendRaw(bytes, cfg.method);
  return res.ok ? { ok: true, message: 'Drawer kick sent.' } : { ok: false, message: res.error };
}

/** Print shelf labels for a product (raw transport). */
export async function printLabelsRaw(label: LabelPrintData, copies: number, opts: LabelOptions): Promise<PrintOutcome> {
  const bytes = buildLabelBytes(label, copies, opts);
  const res = await sendRaw(bytes);
  return res.ok
    ? { ok: true, message: `${copies} label${copies === 1 ? '' : 's'} sent to the printer.` }
    : { ok: false, message: res.error };
}

// ---------------------------------------------------------------------------
// Browser-print transport (styled HTML through the system print dialog)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Browser-print transport (styled HTML through the system print dialog)
// ---------------------------------------------------------------------------

const PX_TO_MM = 25.4 / 96;
/** Chromium caps custom paper at ~200 in (~5080 mm); stay safely below. */
const MAX_ROLL_PAGE_MM = 4400;

/** Wait for every image in the iframe document to load + decode, so the logo
 *  never races the print dialog (a half-loaded image prints blank). */
function waitFrameImages(idoc: Document, timeoutMs = 4000): Promise<void> {
  const imgs = Array.from(idoc.images);
  return Promise.all(
    imgs.map((img) => {
      if (img.complete && img.naturalWidth > 0) {
        return typeof img.decode === 'function' ? img.decode().catch(() => undefined) : Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        let settled = false;
        const done = () => { if (!settled) { settled = true; clearTimeout(t); resolve(); } };
        const t = setTimeout(done, timeoutMs);
        img.addEventListener('load', done, { once: true });
        img.addEventListener('error', done, { once: true });
      });
    }),
  ).then(() => undefined);
}

/** Point the iframe's #pp-page rule at a concrete thermal page size.
 *  `@page { size: 80mm auto }` is INVALID CSS (a length cannot mix with the
 *  auto keyword), so browsers drop it and the printout silently falls back to
 *  A4/Letter — the exact "receipts print A4-sized" bug. Two explicit lengths
 *  (paper width x measured content height) are valid and produce a true
 *  thermal-width page on roll media, PDF and preview alike. */
function setFramePageRule(idoc: Document, paper: number, heightMm: number): void {
  const el = idoc.getElementById('pp-page');
  if (el) el.textContent = `@page { size: ${paper}mm ${Math.ceil(heightMm)}mm; margin: 0; }`;
}

/**
 * Print a standalone HTML document (receipts, test slip, label sheets…)
 * through a hidden iframe, isolated from the app’s print CSS.
 * - widthMm: thermal roll printing. The iframe is laid out at that exact
 *   width, its content is measured, and a valid `size: <w>mm <h>mm` @page
 *   rule is injected before printing. Documents built of `.unit` blocks
 *   (batch receipts) that exceed the printer-safe page ceiling are printed
 *   as consecutive documents — window.print() blocks until each dialog is
 *   dismissed, so they stream one after another.
 * - omit widthMm for A4 sheets.
 */
export function browserPrintHtml(html: string, opts: { widthMm?: number; landscape?: boolean } = {}): void {
  if (typeof window === 'undefined') return;
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  // Real paper width (not 0px) so the document lays out exactly as it will
  // print and the height measurement below is faithful.
  iframe.style.cssText =
    `position:fixed;right:0;bottom:0;border:0;visibility:hidden;` +
    `width:${opts.widthMm ?? 210}mm;height:0;`;
  document.body.appendChild(iframe);
  const page = opts.widthMm
    ? '@page { margin: 0; }' // size is set from the measured content, below
    : `@page { size: A4 ${opts.landscape ? 'landscape' : 'portrait'}; margin: 8mm; }`;
  const doc = `<!doctype html><html><head><meta charset="utf-8"><style id="pp-page">
    ${page}
  </style><style>
    html, body { margin: 0; padding: 0; background: #fff; }
    body { font-family: ui-monospace, 'Courier New', monospace; color: #000; font-size: 12px; line-height: 1.35; }
    img, svg { max-width: 100%; }
  </style></head><body>${html}</body></html>`;
  const cleanup = () => { window.setTimeout(() => iframe.remove(), 60_000); };

  iframe.onload = () => {
    const win = iframe.contentWindow;
    const idoc = iframe.contentDocument;
    if (!win || !idoc) { cleanup(); return; }
    void (async () => {
      await waitFrameImages(idoc);
      if (opts.widthMm) {
        const paper = opts.widthMm;
        const measure = (el: HTMLElement) => Math.ceil(el.offsetHeight * PX_TO_MM);
        // Documents opt into chunkable units (batch receipts + cut lines);
        // anything else prints as one measured page.
        const units = Array.from(idoc.querySelectorAll<HTMLElement>('.unit'));
        if (units.length === 0) {
          const h = Math.max(paper, Math.min(MAX_ROLL_PAGE_MM, measure(idoc.body) + 1));
          setFramePageRule(idoc, paper, h);
        } else {
          const heights = units.map(measure);
          const total = heights.reduce((a, b) => a + b, 0);
          if (total <= MAX_ROLL_PAGE_MM) {
            setFramePageRule(idoc, paper, Math.max(paper, total + 1));
          } else {
            // Huge batch: split into consecutive chunks, each a valid page.
            let i = 0;
            while (i < units.length) {
              let acc = 0;
              const start = i;
              while (i < units.length && (acc === 0 || acc + heights[i]! <= MAX_ROLL_PAGE_MM)) {
                acc += heights[i]!;
                i += 1;
              }
              units.forEach((u, idx) => { u.style.display = idx >= start && idx < i ? '' : 'none'; });
              setFramePageRule(idoc, paper, Math.max(paper, acc + 1));
              win.print();
            }
            units.forEach((u) => { u.style.display = ''; });
            cleanup();
            return;
          }
        }
      }
      win.focus();
      win.print();
      cleanup();
    })();
  };
  iframe.srcdoc = doc;
}

/** Thermal-width test slip through the browser (for the default method). */
export function browserTestSlip(cfg: PrinterConfig, orgName: string): void {
  const cols = charsForPaper(cfg.paper);
  const now = new Date().toLocaleString('en-GB');
  browserPrintHtml(`
    <div style="width:${cfg.paper === 58 ? 54 : 76}mm; margin:0 auto; text-align:center;">
      <div style="font-size:15px;font-weight:700;">${escapeHtml(orgName)}</div>
      <div>DEVICE TEST</div>
      <div>${now}</div>
      <div style="white-space:pre;border-top:1px dashed #000;border-bottom:1px dashed #000;padding:4px 0;margin:6px 0;text-align:left;">
Printer path: Browser print
Paper: ${cfg.paper} mm (${cols} columns)
Device: system print dialog
      </div>
      <div style="font-weight:700;">If you can read this, printing works.</div>
      <div style="margin-top:8px;"><svg id="t-bc"></svg></div>
      <div style="margin-top:8px;font-size:10px;">Choose your thermal printer in the print dialog, or switch to USB / Local bridge in Settings &rarr; Devices for automatic printing.</div>
    </div>
    <script>
      // Barcode drawn inline without dependencies: CODE128 is added by the
      // app when printing via the label dialog; here a simple visual ruler.
      document.getElementById('t-bc').outerHTML = '<div style="font-family:monospace;letter-spacing:2px;">|||| ||| ||||| || ||||</div>';
    </script>
  `, { widthMm: cfg.paper });
}

/** Raw test slip over the configured raw transport. */
export async function rawTestSlip(cfg: PrinterConfig): Promise<PrintOutcome> {
  if (cfg.method === 'browser') return { ok: false, message: 'Browser print uses the system print dialog — press “Test print” to open it.' };
  const methodLabel = cfg.method === 'webusb' ? 'USB (WebUSB)' : `Local bridge → ${cfg.bridgeHost || '127.0.0.1'}:${cfg.bridgePort}`;
  const bytes = buildTestSlipBytes({ paper: cfg.paper, method: methodLabel, deviceHint: cfg.method === 'bridge' ? cfg.bridgeUrl : undefined, autoCut: cfg.autoCut });
  const res = await sendRaw(bytes, cfg.method);
  return res.ok ? { ok: true, message: `Test slip sent (${res.detail ?? methodLabel}).` } : { ok: false, message: res.error };
}
