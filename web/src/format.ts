/** Number formatting / parsing for the UI. Pure; unit-tested in format.test.ts. */

const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

/** U+2212 MINUS SIGN reads better than a hyphen next to tabular digits. */
export const MINUS = '−';

export function fmtNumber(n: number): string {
  if (!Number.isFinite(n)) return '–';
  const s = nf.format(Math.abs(n));
  return n < 0 ? MINUS + s : s;
}

export function fmtCompact(n: number): string {
  if (!Number.isFinite(n)) return '–';
  const s = Math.abs(n) < 10_000 ? nf.format(Math.abs(n)) : compact.format(Math.abs(n));
  return n < 0 ? MINUS + s : s;
}

/** "+3,350", "−150", "0". */
export function fmtSigned(n: number): string {
  if (!Number.isFinite(n)) return '–';
  if (n === 0) return '0';
  return (n > 0 ? '+' : MINUS) + nf.format(Math.abs(n));
}

/** Appends a unit after a space: "+3,350 $". Empty unit -> just the number. */
export function withUnit(s: string, unit?: string): string {
  const u = (unit ?? '').trim();
  return u ? `${s} ${u}` : s;
}

export type Sign = 'pos' | 'neg' | 'zero';
export function signOf(n: number): Sign {
  return n > 0 ? 'pos' : n < 0 ? 'neg' : 'zero';
}

/**
 * Parses what a person types into a number field. Accepts "3500", "-150",
 * "−150", "3.5", "3,5", "3.500" (dot thousands), "3.500,25", "+20", "1 250".
 * Returns null when the text is not a number.
 */
export function parseNumberInput(raw: string): number | null {
  let s = raw.trim().replace(/−/g, '-').replace(/[\s ]/g, '');
  if (s === '') return null;
  if (s.startsWith('+')) s = s.slice(1);
  // en-US first ("1,234" = 1234, "1.234" = 1.234); comma decimals ("3,5") and dot grouping with
  // a comma decimal or several groups ("3.500,25", "1.234.567") still parse.
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) {
    s = s.replace(/,/g, '');
  } else if (/^-?\d{1,3}(\.\d{3})+,\d+$/.test(s) || /^-?\d{1,3}(\.\d{3}){2,}$/.test(s)) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (/^-?\d+,\d+$/.test(s)) {
    s = s.replace(',', '.');
  }
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** A stat/table value: number when it parses as one, otherwise the trimmed text. */
export function numberOrText(raw: string): number | string {
  const n = parseNumberInput(raw);
  return n === null ? raw.trim() : n;
}

/** Display for table cells and stat values that may be number or string. */
export function fmtValue(v: number | string | undefined | null): string {
  if (v === undefined || v === null) return '';
  return typeof v === 'number' ? fmtNumber(v) : v;
}
