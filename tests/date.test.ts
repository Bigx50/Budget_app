import { describe, expect, it } from 'vitest';
import {
  formatMonthLabel,
  formatShortDate,
  getMonthKey,
  getWeekdayIndex,
  normalizeDate,
} from '../src/utils/date';

describe('date normalization and formatting utilities', () => {
  it('normalizes YYYY-MM-DD, MM/DD/YYYY, M/D/YY, and ISO timestamps', () => {
    expect(normalizeDate('2026-12-01')).toBe('2026-12-01');
    expect(normalizeDate('12/5/2026')).toBe('2026-12-05');
    expect(normalizeDate('1/9/26')).toBe('2026-01-09');
    expect(normalizeDate('2026/02/28')).toBe('2026-02-28');
    expect(normalizeDate('2026-12-01T18:30:00.000Z')).toBe('2026-12-01');
  });

  it('normalizes text-month bank formats and US dates with trailing timestamps', () => {
    expect(normalizeDate('Oct 15, 2026')).toBe('2026-10-15');
    expect(normalizeDate('October 15 2026')).toBe('2026-10-15');
    expect(normalizeDate('Aug. 5, 26')).toBe('2026-08-05');
    expect(normalizeDate('15-Oct-2026')).toBe('2026-10-15');
    expect(normalizeDate('15 Oct 26')).toBe('2026-10-15');
    expect(normalizeDate('10/15/2026 12:00 PM')).toBe('2026-10-15');
    expect(normalizeDate('8/1/26 09:30:00')).toBe('2026-08-01');
  });

  it('rejects impossible calendar dates', () => {
    expect(normalizeDate('2026-02-30')).toBeNull();
    expect(normalizeDate('13/40/2026')).toBeNull();
    expect(normalizeDate('Feb 30, 2026')).toBeNull();
    expect(normalizeDate('32-Oct-2026')).toBeNull();
    expect(normalizeDate('not a date')).toBeNull();
  });

  it('formats months, short dates, and UTC-safe weekday indices (Mon=0..Sun=6)', () => {
    expect(getMonthKey('2026-12-05')).toBe('2026-12');
    expect(formatMonthLabel('2026-12')).toBe('December 2026');
    expect(formatMonthLabel('2026-12', true)).toBe('Dec 2026');
    expect(formatShortDate('2026-12-05')).toBe('Dec 5, 2026');
    expect(getWeekdayIndex('2026-12-07')).toBe(0); // Monday
    expect(getWeekdayIndex('2026-12-05')).toBe(5); // Saturday
    expect(getWeekdayIndex('2026-12-06')).toBe(6); // Sunday
  });
});
