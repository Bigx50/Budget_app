const currencyFormatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Converts a dollar number to integer cents using symmetric half-away-from-zero decimal scaling
 * so values like 10.005, 100.005, and -1.005 round accurately without IEEE-754 drift.
 */
export function toCents(val: number): number {
  if (!Number.isFinite(val) || val === 0) return 0;
  const sign = val < 0 ? -1 : 1;
  const abs = Math.abs(val);
  // Shift decimal right by 2 places via string exponent to avoid binary float multiplication drift
  const scaled = Number(`${abs}e+2`);
  const cents = Number.isFinite(scaled) ? Math.round(scaled) : Math.round(abs * 100);
  const result = sign * cents;
  return Object.is(result, -0) ? 0 : result;
}

/**
 * Converts integer cents back into a 2-decimal dollar number.
 */
export function fromCents(cents: number): number {
  if (!Number.isFinite(cents) || cents === 0) return 0;
  const result = Math.round(cents) / 100;
  return Object.is(result, -0) ? 0 : result;
}

/**
 * Rounds any numeric value strictly to 2 decimal places.
 */
export function roundMoney(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return fromCents(toCents(val));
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
 * Formats a non-negative amount for numeric input fields strictly to 2 decimals ("0.00").
 * Negative inputs clamp consistently to "0.00" across both number and string inputs.
 */
export function formatInputAmount(val: string | number): string {
  const parsed = typeof val === 'number' ? (Number.isFinite(val) ? val : null) : parseCurrencyString(val);
  if (parsed === null || parsed <= 0) return '0.00';
  return roundMoney(parsed).toFixed(2);
}

/**
 * Parses currency strings like "$1,234.56", "$-120.50", "-$120.50", "($42.10)", "(-$42.10)",
 * Unicode minus "−50.00", "+$300", "120.50-", "120.50 CR", or "120." into a 2-decimal number.
 * Returns null if the input does not contain a valid number.
 */
export function parseCurrencyString(raw: string | number): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? roundMoney(raw) : null;
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let negative = false;
  let cleaned = trimmed
    // Normalize Unicode minus (U+2212), en-dash, em-dash to ASCII hyphen
    .replace(/[\u2212\u2013\u2014]/g, '-')
    // Strip ISO currency codes (USD, CAD, EUR, GBP, etc.)
    .replace(/\b(?:USD|CAD|AUD|EUR|GBP|JPY)\b/gi, '')
    .trim();

  // Accounting negative format: ($123.45) or (-$123.45)
  if (cleaned.startsWith('(') && cleaned.endsWith(')')) {
    negative = true;
    cleaned = cleaned.slice(1, -1).trim();
  }

  // Trailing DR / CR indicators used by some bank exports
  if (/\bDR$/i.test(cleaned)) {
    negative = true;
    cleaned = cleaned.replace(/\bDR$/i, '').trim();
  } else if (/\bCR$/i.test(cleaned)) {
    cleaned = cleaned.replace(/\bCR$/i, '').trim();
  }

  // Strip currency symbols and thousands commas/spaces BEFORE checking sign so "$-120.50" works
  cleaned = cleaned.replace(/[$\u00A3\u20AC\u00A5,\s]/g, '');

  // Leading sign
  if (cleaned.startsWith('-')) {
    negative = true;
    cleaned = cleaned.slice(1);
  } else if (cleaned.startsWith('+')) {
    cleaned = cleaned.slice(1);
  }

  // Trailing sign (e.g., "120.50-" or "120.50+")
  if (cleaned.endsWith('-')) {
    negative = true;
    cleaned = cleaned.slice(0, -1);
  } else if (cleaned.endsWith('+')) {
    cleaned = cleaned.slice(0, -1);
  }

  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(cleaned)) {
    return null;
  }

  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) return null;
  return roundMoney(negative ? -parsed : parsed);
}

/**
 * Formats a percentage safely with fixed decimal places, preventing "-0.0%".
 */
export function formatPercent(val: number | null, decimals = 1): string {
  if (val === null || !Number.isFinite(val)) return '—';
  const normalized = Object.is(val, -0) || Math.abs(val) < 10 ** -(decimals + 1) ? 0 : val;
  return `${normalized.toFixed(decimals)}%`;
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
