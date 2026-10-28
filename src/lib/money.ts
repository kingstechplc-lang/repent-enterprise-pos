// Repent Enterprise — money utilities. Developed and Powered by KINGSTECH PLC.
// ALL money is integer minor units (pesewas). Never floats.

export const CURRENCY_SYMBOL = 'GH₵';

export function formatMoney(minor: number | null | undefined, symbol = CURRENCY_SYMBOL): string {
  const v = Math.round(minor ?? 0);
  const neg = v < 0;
  const abs = Math.abs(v);
  const s = (abs / 100).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${neg ? '-' : ''}${symbol} ${s}`;
}

/** Parse a user-entered amount like "12.50" or "12,50" into minor units (1250). */
export function parseMoney(input: string | number): number {
  if (typeof input === 'number') return Math.round(input * 100);
  const cleaned = input.replace(/[^0-9.\-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.') return 0;
  return Math.round(parseFloat(cleaned) * 100);
}

export function toMinor(major: number): number {
  return Math.round(major * 100);
}

export function toMajor(minor: number): number {
  return Math.round(minor) / 100;
}

/** Integer percent-of helpers that avoid float drift. */
export function pctOf(amount: number, bp: number): number {
  return Math.round((amount * bp) / 10000);
}

export function addMoney(...amounts: number[]): number {
  return amounts.reduce((a, b) => a + Math.round(b), 0);
}
