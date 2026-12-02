const currencyFormatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Converts a dollar number to integer cents to avoid IEEE-754 floating-point drift.
 */
export function toCents(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round((val + Number.EPSILON) * 100);
}

/**
 * Converts integer cents back into a 2-decimal dollar number.
 */
export function fromCents(cents: number): number {
  if (!Number.isFinite(cents)) return 0;
  return Math.round(cents) / 100;
}

/**
 * Rounds any numeric value strictly to 2 decimal places.
 */
export function roundMoney(val: number): number {
  if (!Number.isFinite(val)) return 0;
  const rounded = fromCents(toCents(val));
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Formats a numeric value strictly to 2 decimal places ($X,XXX.XX).
 * Supports signed mode (+$120.00 / -$120.00).
 */
export function formatCurrency(
  val: number,
  options?: { signed?: boolean }
): string {
  const safe = roundMoney(val);
  const absFormatted = currencyFormatter.format(Math.abs(safe));
  if (safe < 0) {
    return `-${absFormatted}`;
  }
  if (options?.signed && safe > 0) {
    return `+${absFormatted}`;
  }
  return absFormatted;
}

/**
 * Formats an amount for numeric input fields strictly to 2 decimals ("0.00").
 */
export function formatInputAmount(val: string | number): string {
  if (typeof val === 'number') {
    return roundMoney(Math.max(0, val)).toFixed(2);
  }
  const parsed = parseCurrencyString(val);
  if (parsed === null) return '0.00';
  return roundMoney(Math.abs(parsed)).toFixed(2);
}

/**
 * Parses currency strings like "$1,234.56", "($42.10)", "-19.5", "+$300" into a 2-decimal number.
 * Returns null if the input does not contain a valid number.
 */
export function parseCurrencyString(raw: string | number): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? roundMoney(raw) : null;
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let negative = false;
  let cleaned = trimmed;

  // Accounting negative format: ($123.45)
  if (cleaned.startsWith('(') && cleaned.endsWith(')')) {
    negative = true;
    cleaned = cleaned.slice(1, -1).trim();
  }

  // Detect leading or trailing minus/plus signs
  if (cleaned.startsWith('-')) {
    negative = true;
    cleaned = cleaned.slice(1).trim();
  } else if (cleaned.startsWith('+')) {
    cleaned = cleaned.slice(1).trim();
  }

  // Strip currency symbols, spaces, and thousands commas
  cleaned = cleaned.replace(/[$\u00A3\u20AC\u00A5,\s]/g, '');

  // Handle trailing minus sign (e.g., "120.50-")
  if (cleaned.endsWith('-')) {
    negative = true;
    cleaned = cleaned.slice(0, -1);
  }

  if (!/^\d*(\.\d+)?$/.test(cleaned) || cleaned === '' || cleaned === '.') {
    return null;
  }

  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) return null;
  return roundMoney(negative ? -parsed : parsed);
}

/**
 * Formats a percentage safely with fixed decimal places.
 */
export function formatPercent(val: number | null, decimals = 1): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return `${val.toFixed(decimals)}%`;
}

/**
 * Sums an array of dollar amounts safely using integer cents.
 */
export function sumMoney(values: readonly number[]): number {
  let cents = 0;
  for (const v of values) {
    cents += toCents(v);
  }
  return fromCents(cents);
}
