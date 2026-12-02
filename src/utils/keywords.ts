const GENERIC_CATEGORIES = new Set(['', 'other', 'uncategorized', 'none', 'general']);

const NOISE_PREFIXES = [
  /^sq\s*\*\s*/i,
  /^tst\s*\*\s*/i,
  /^sp\s*\*\s*/i,
  /^pos\s+(?:debit\s+|purchase\s+)?/i,
  /^purchase\s+(?:authorized\s+on\s+\d{1,2}\/\d{1,2}\s+)?/i,
  /^debit\s+card\s+purchase\s+/i,
  /^checkcard\s+\d*\s*/i,
  /^ach\s+(?:debit|credit|withdrawal|deposit)\s+/i,
];

const STOP_WORDS = new Set([
  'the',
  'inc',
  'llc',
  'corp',
  'co',
  'store',
  'shop',
  'market',
  'payment',
  'online',
  'order',
  'card',
  'purchase',
  'debit',
  'credit',
  'usa',
  'us',
]);

/**
 * Returns true if a category should be auto-filled by the keyword engine.
 */
export function shouldAutoCategorize(category: string | undefined | null): boolean {
  if (!category) return true;
  return GENERIC_CATEGORIES.has(category.trim().toLowerCase());
}

/**
 * Matches a transaction description against keywordRules using longest-keyword-first priority
 * for maximum specificity.
 */
export function matchKeywordCategory(
  description: string,
  rules: Record<string, string>
): string | null {
  const normalized = description.trim().toLowerCase();
  if (!normalized) return null;

  const entries = Object.entries(rules)
    .map(([keyword, category]) => [keyword.trim().toLowerCase(), category.trim()] as const)
    .filter(([keyword, category]) => keyword.length > 0 && category.length > 0)
    .sort((a, b) => b[0].length - a[0].length);

  for (const [keyword, category] of entries) {
    if (normalized.includes(keyword)) {
      return category;
    }
  }
  return null;
}

/**
 * Extracts a clean, reusable merchant keyword from a transaction description for adaptive learning.
 * Example: "SQ *TRADER JOE'S #142" -> "trader joe's"
 * Example: "Biweekly Payroll Deposit" -> "biweekly payroll deposit"
 */
export function extractMerchantKeyword(description: string): string | null {
  let cleaned = description.trim().toLowerCase();
  if (!cleaned) return null;

  for (const prefix of NOISE_PREFIXES) {
    cleaned = cleaned.replace(prefix, '');
  }

  // Strip store numbers (#1234), trailing numeric codes, dates, and URLs
  cleaned = cleaned
    .replace(/#\s*\d+[a-z0-9-]*/g, ' ')
    .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, ' ')
    .replace(/\b\d{3,}\b/g, ' ')
    .replace(/\.com\b/g, '')
    .replace(/[^a-z0-9'&\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return null;

  // Keep up to the first 3 meaningful words so rule stays reusable across branches
  const words = cleaned.split(' ').filter((w) => w.length > 0);
  const meaningful = words.filter((w) => !STOP_WORDS.has(w) || words.length <= 2);
  const chosen = (meaningful.length > 0 ? meaningful : words).slice(0, 3).join(' ').trim();

  if (chosen.length < 2) return null;
  return chosen;
}
