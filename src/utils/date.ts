const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const SHORT_MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
export const WEEKDAY_FULL_NAMES = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function isValidYmd(year: number, month: number, day: number): boolean {
  if (year < 1900 || year > 2199 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

const MONTH_LOOKUP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

/**
 * Normalizes YYYY-MM-DD, YYYY/MM/DD, MM/DD/YYYY, M/D/YYYY, "Oct 15, 2026", "15-Oct-2026",
 * or ISO timestamps into canonical YYYY-MM-DD.
 */
export function normalizeDate(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // ISO prefix: YYYY-MM-DD or YYYY/MM/DD (optionally followed by T... or time)
  const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/.exec(trimmed);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (isValidYmd(y, m, d)) {
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
    return null;
  }

  // US format: MM/DD/YYYY or MM-DD-YYYY (supports 2-digit year as 20xx)
  const usMatch = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})(?:\s.*)?$/.exec(trimmed);
  if (usMatch) {
    const m = Number(usMatch[1]);
    const d = Number(usMatch[2]);
    let y = Number(usMatch[3]);
    if (y < 100) y += 2000;
    if (isValidYmd(y, m, d)) {
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
    return null;
  }

  // Text month: "Oct 15, 2026" or "October 15 2026"
  const mdyText = /^([a-zA-Z]{3,9})\.?\s+(\d{1,2})(?:,)?\s+(\d{2,4})$/.exec(trimmed);
  if (mdyText) {
    const m = MONTH_LOOKUP[mdyText[1]!.toLowerCase()];
    const d = Number(mdyText[2]);
    let y = Number(mdyText[3]);
    if (y < 100) y += 2000;
    if (m && isValidYmd(y, m, d)) {
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
    return null;
  }

  // Day-Month-Year text: "15-Oct-2026" or "15 Oct 2026"
  const dmyText = /^(\d{1,2})[-\s]+([a-zA-Z]{3,9})\.?[-\s]+(\d{2,4})$/.exec(trimmed);
  if (dmyText) {
    const d = Number(dmyText[1]);
    const m = MONTH_LOOKUP[dmyText[2]!.toLowerCase()];
    let y = Number(dmyText[3]);
    if (y < 100) y += 2000;
    if (m && isValidYmd(y, m, d)) {
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
    return null;
  }

  return null;
}

export function getTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

export function getMonthKey(dateIso: string): string {
  return dateIso.slice(0, 7);
}

export function formatMonthLabel(monthKey: string, short = false): string {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) return monthKey;
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  const names = short ? SHORT_MONTH_NAMES : MONTH_NAMES;
  const name = names[monthIdx];
  if (!name) return monthKey;
  return `${name} ${year}`;
}

export function formatShortDate(dateIso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso);
  if (!match) return dateIso;
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  const month = SHORT_MONTH_NAMES[monthIdx] ?? match[2];
  return `${month} ${day}, ${match[1]}`;
}

/**
 * Returns 0 for Monday ... 6 for Sunday (UTC-safe for YYYY-MM-DD strings).
 */
export function getWeekdayIndex(dateIso: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso);
  if (!match) return 0;
  const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  const jsDay = d.getUTCDay(); // 0=Sun..6=Sat
  return jsDay === 0 ? 6 : jsDay - 1;
}
