// Repent Enterprise — barcode / QR scanner capture.
// Developed and Powered by KINGSTECH PLC.
//
// Virtually every retail scanner sold in Ghana (Honeywell, Zebra, Netum,
// Inateck, Alacrity…) ships in USB HID "keyboard wedge" mode: it types the
// code extremely fast and ends with Enter. That needs NO drivers and works
// identically on cloud and local deployments, online and offline — the only
// requirement is a browser tab that can hear the keyboard.
//
// This module distinguishes scans from typing by timing: wedge bursts arrive
// with inter-key gaps under ~60 ms (real scanners: 1–15 ms), far faster than
// any human. A qualifying burst + Enter is intercepted (the POS search box is
// cleared and the product added); slow typing + Enter passes through to the
// app untouched, so the search box behaves normally.
//
// Serial/Bluetooth SPP-only scanners can be put into HID mode with a scan of
// the configuration barcode in their manual — the recommended setup.

'use client';

import { useEffect } from 'react';

// ---------------------------------------------------------------------------
// Scanner configuration (per terminal, like printer config)
// ---------------------------------------------------------------------------

export interface ScannerConfig {
  enabled: boolean;
  minLength: number;   // codes shorter than this are never treated as scans
  suffixEnter: boolean; // does the scanner send Enter after the code?
}

export const DEFAULT_SCANNER_CONFIG: ScannerConfig = { enabled: true, minLength: 4, suffixEnter: true };

const STORAGE_KEY = 'repent.peripherals.scanner.v1';
const CHANGE_EVENT = 'repent:scanner-config';

export function loadScannerConfig(): ScannerConfig {
  if (typeof window === 'undefined') return DEFAULT_SCANNER_CONFIG;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SCANNER_CONFIG;
    const parsed = JSON.parse(raw) as Partial<ScannerConfig>;
    return {
      enabled: parsed.enabled !== false,
      minLength: Math.max(2, Math.min(64, Number(parsed.minLength) || 4)),
      suffixEnter: parsed.suffixEnter !== false,
    };
  } catch {
    return DEFAULT_SCANNER_CONFIG;
  }
}

export function saveScannerConfig(cfg: ScannerConfig): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: cfg }));
}

// ---------------------------------------------------------------------------
// Beeps — scanner feedback without audio assets (WebAudio oscillators)
// ---------------------------------------------------------------------------

let audioCtx: AudioContext | null = null;

function tone(freq: number, ms: number, delayMs = 0, gainValue = 0.06): void {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
    if (audioCtx.state === 'suspended') void audioCtx.resume();
    const start = audioCtx.currentTime + delayMs / 1000;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(gainValue, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + ms / 1000);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(start);
    osc.stop(start + ms / 1000 + 0.02);
  } catch { /* audio blocked — silent fallback */ }
}

/** Friendly confirmation beep for a successful scan. */
export function beepOk(): void {
  tone(1318, 70);
}

/** Lower double-beep: scan rejected / product not found. */
export function beepErr(): void {
  tone(233, 90);
  tone(185, 120, 110);
}

// ---------------------------------------------------------------------------
// Core capture — timing-based keyboard-wedge detection
// ---------------------------------------------------------------------------

export interface ScanStats {
  chars: number;
  durationMs: number;
  avgGapMs: number;
  maxGapMs: number;
}

export interface ScanHandlerOptions {
  minLength?: number;
  /** Inter-key gap above which a burst is considered typing (ms). */
  maxGapMs?: number;
  /** Flush without Enter after this quiet period (scanners with suffix off). */
  quietMs?: number;
  suffixEnter?: boolean;
}

export interface ScanListener { detach: () => void }

/**
 * Attach a global scan listener. Returns a detach function. Used directly by
 * the settings test pad and indirectly through useBarcodeScanner.
 */
export function attachScannerListener(onScan: (code: string, stats: ScanStats) => void, opts: ScanHandlerOptions = {}): ScanListener {
  const { minLength = 4, maxGapMs = 60, quietMs = 140, suffixEnter = true } = opts;
  let chars: string[] = [];
  let times: number[] = [];
  let flushTimer: number | undefined;

  const clear = () => { chars = []; times = []; };

  const evaluate = (): boolean => {
    if (chars.length < Math.max(2, minLength) || times.length < 2) return false;
    const gaps: number[] = [];
    for (let i = 1; i < times.length; i++) gaps.push(times[i] - times[i - 1]);
    const maxGap = Math.max(...gaps);
    const avgGap = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    if (!(maxGap <= maxGapMs && avgGap <= maxGapMs * 0.75)) return false;
    const code = chars.join('');
    onScan(code, {
      chars: chars.length,
      durationMs: times[times.length - 1] - times[0],
      avgGapMs: Math.round(avgGap * 10) / 10,
      maxGapMs: maxGap,
    });
    return true;
  };

  const scheduleFlush = () => {
    if (suffixEnter) return;
    window.clearTimeout(flushTimer);
    flushTimer = window.setTimeout(() => { evaluate(); clear(); }, quietMs);
  };

  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.isComposing) { clear(); return; }
    if (ev.key === 'Escape') { clear(); return; }
    if (ev.key === 'Enter') {
      if (chars.length > 0 && evaluate()) {
        // Qualified scan: swallow the Enter so the app (e.g. POS search
        // submit) does not ALSO handle it, and wipe the burst.
        ev.preventDefault();
        ev.stopImmediatePropagation();
      }
      clear();
      return;
    }
    if (ev.ctrlKey || ev.metaKey || ev.altKey) { clear(); return; }
    if (ev.key.length !== 1) return; // arrows, F-keys, etc. don't break a burst
    const now = performance.now();
    if (times.length > 0 && now - times[times.length - 1] > maxGapMs) clear(); // slow → typing
    chars.push(ev.key);
    times.push(now);
    scheduleFlush();
  };

  window.addEventListener('keydown', onKeyDown, { capture: true });
  return {
    detach: () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true } as AddEventListenerOptions);
      window.clearTimeout(flushTimer);
    },
  };
}

// ---------------------------------------------------------------------------
// React hook — respects the terminal's saved scanner config
// ---------------------------------------------------------------------------

/**
 * Global scan capture for a screen. `enabled` should already account for the
 * UI state (e.g. no dialogs open); the terminal-level config (scanner off,
 * min length) is merged in automatically.
 */
export function useBarcodeScanner(
  onScan: (code: string, stats: ScanStats) => void,
  enabled: boolean,
  opts: ScanHandlerOptions = {},
): void {
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    const cfg = loadScannerConfig();
    if (!cfg.enabled) return;
    const listener = attachScannerListener(onScan, { ...opts, minLength: opts.minLength ?? cfg.minLength, suffixEnter: opts.suffixEnter ?? cfg.suffixEnter });
    return listener.detach;
    // onScan identity: callers pass stable useCallback handlers.
  }, [enabled, onScan, opts.minLength, opts.suffixEnter]);
}
