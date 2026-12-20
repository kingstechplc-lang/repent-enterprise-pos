#!/usr/bin/env python3
"""Repent Enterprise — regenerate the ESC/POS raster logo constants.

Takes the official logo JPEG (upload/), crops the emblem (the analysis that
produced EMBLEM is recorded in worklog.md Task 29), converts it to grayscale,
resizes to the print-head dot width for each paper size, Floyd-Steinberg
dithers it to 1-bit, and writes src/lib/peripherals/thermal-logo.ts as base64.

Run from the repo root:  python3 scripts/gen-thermal-logo.py
Requires Pillow. Developed and Powered by KINGSTECH PLC.
"""
import base64
from PIL import Image

SRC = 'upload/WhatsApp Image 2026-10-28 at 11.11.37 AM.jpeg'
OUT = 'src/lib/peripherals/thermal-logo.ts'
# Emblem content bbox from pixel analysis (bag + baby + RE + wings + book).
EMBLEM = (120, 57, 844, 463)
PAD = 8  # px of breathing room around the emblem

# Standard 203.75 dpi print-head dot counts per paper width.
WIDTHS = {58: 384, 80: 576}

src = Image.open(SRC).convert('L')
emblem = src.crop((EMBLEM[0] - PAD, EMBLEM[1] - PAD, EMBLEM[2] + 1 + PAD, EMBLEM[3] + 1 + PAD))

entries = []
for paper, dots in sorted(WIDTHS.items()):
    height = round(dots * emblem.height / emblem.width)
    im = emblem.resize((dots, height), Image.LANCZOS)
    bw = im.convert('1', dither=Image.FLOYDSTEINBERG)
    # PIL mode '1' packs 1 = WHITE; ESC/POS raster wants 1 = BURN (black).
    # Invert every byte so the white background burns nothing and the emblem burns.
    data = bytes(b ^ 0xFF for b in bw.tobytes())  # rows top->bottom, MSB first
    b64 = base64.b64encode(data).decode()
    entries.append((paper, dots, height, b64))
    print(f'{paper}mm: {dots}x{height} dots, {len(data):,} bytes raw, {len(b64):,} base64')

def b64_block(b64: str) -> str:
    # Adjacent string literals need an explicit + in JS — join lines with ' +'.
    lines = ["    '" + b64[i:i + 100] + "'" for i in range(0, len(b64), 100)]
    return '\n'.join(line + (' +' if i < len(lines) - 1 else '') for i, line in enumerate(lines))

ts = f"""// GENERATED FILE — do not edit by hand.
// Regenerate with: python3 scripts/gen-thermal-logo.py
// Source: upload/WhatsApp Image 2026-10-28 at 11.11.37 AM.jpeg — the official
// Repent Enterprise logo (emblem crop). Grayscale -> Lanczos resize to the
// print-head dot width -> Floyd-Steinberg 1-bit dither, polarity-inverted for
// ESC/POS (PIL packs 1 = white; GS v 0 wants 1 = burn, so bytes are XOR 0xFF).
// Developed and Powered by KINGSTECH PLC.

export interface ThermalBitmap {{
  /** Dots across the print head. */
  width: number;
  /** Rows. */
  height: number;
  /** GS v 0 payload: row-major, MSB first, 1 = burn. */
  bytes: Uint8Array;
}}

function decode(b64: string): Uint8Array {{
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}}
"""
for paper, dots, height, b64 in entries:
    ts += f"""
export const THERMAL_LOGO_{paper}: ThermalBitmap = {{
  width: {dots},
  height: {height},
  bytes: decode(
{b64_block(b64)}
  ),
}};
"""
ts += """
/** The logo bitmap matching the configured paper width. */
export function thermalLogoFor(paper: 58 | 80): ThermalBitmap {
  return paper === 58 ? THERMAL_LOGO_58 : THERMAL_LOGO_80;
}
"""

with open(OUT, 'w') as f:
    f.write(ts)
print('wrote', OUT)
