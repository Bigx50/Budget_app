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

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Tests whether `keyword` appears in `normalizedText` respecting word boundaries on alphanumeric
 * edges so e.g. "rent" does not falsely match "parent" or "current", and "shell" does not match "michelle".
 */
function matchesKeywordToken(normalizedText: string, keyword: string): boolean {
  const escaped = escapeRegex(keyword);
  const startBoundary = /^[a-z0-9]/.test(keyword) ? '(?:^|[^a-z0-9])' : '';
  const endBoundary = /[a-z0-9]$/.test(keyword) ? '(?:$|[^a-z0-9])' : '';
  const pattern = new RegExp(`${startBoundary}${escaped}${endBoundary}`, 'i');
  return pattern.test(normalizedText);
}

/**
 * Returns true if a category should be auto-filled by the keyword engine.
 */
export function shouldAutoCategorize(category: string | undefined | null): boolean {
  if (!category) return true;
  return GENERIC_CATEGORIES.has(category.trim().toLowerCase());
}

export interface KeywordRuleMatch {
  keyword: string;
  category: string;
}

/**
 * Matches a transaction description against keywordRules using longest-keyword-first priority
 * with word-boundary safety, returning both the matched keyword and assigned category.
 */
export function matchKeywordRuleDetail(
  description: string,
  rules: Record<string, string>
): KeywordRuleMatch | null {
  const normalized = description.trim().toLowerCase();
  if (!normalized) return null;

  const entries = Object.entries(rules)
    .map(([keyword, category]) => [keyword.trim().toLowerCase(), category.trim()] as const)
    .filter(([keyword, category]) => keyword.length > 0 && category.length > 0)
    .sort((a, b) => b[0].length - a[0].length || a[0].localeCompare(b[0]));

  for (const [keyword, category] of entries) {
    if (matchesKeywordToken(normalized, keyword)) {
      return { keyword, category };
    }
  }
  return null;
}

/**
 * Matches a transaction description against keywordRules using longest-keyword-first priority
 * with word-boundary safety so short words never trigger inside unrelated words.
 */
export function matchKeywordCategory(
  description: string,
  rules: Record<string, string>
): string | null {
  return matchKeywordRuleDetail(description, rules)?.category ?? null;
}

/**
 * Extracts a clean, reusable merchant keyword from a transaction description for adaptive learning.
 * Strips processor prefixes (SQ *, TST*, POS), store numbers (#1234), dates, and random alphanumeric
 * transaction reference codes (e.g., AMZN MKTP US*2X9K1L -> "amzn mktp").
 */
export function extractMerchantKeyword(description: string): string | null {
  let cleaned = description.trim().toLowerCase();
  if (!cleaned) return null;

  for (const prefix of NOISE_PREFIXES) {
    cleaned = cleaned.replace(prefix, '');
  }

  cleaned = cleaned
    .replace(/#\s*\d+[a-z0-9-]*/g, ' ')
    .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, ' ')
    .replace(/\*[a-z0-9]{4,}\b/g, ' ')
    .replace(/\b(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{5,}\b/g, ' ')
    .replace(/\b\d{3,}\b/g, ' ')
    .replace(/\.com\b/g, '')
    .replace(/[^a-z0-9'&\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return null;

  const words = cleaned.split(' ').filter((w) => w.length > 0);
  const meaningful = words.filter((w) => !STOP_WORDS.has(w) || words.length <= 2);
  const chosen = (meaningful.length > 0 ? meaningful : words).slice(0, 3).join(' ').trim();

  if (chosen.length < 2) return null;
  return chosen;
}
