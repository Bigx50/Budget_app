import { describe, expect, it } from 'vitest';
import { DEFAULT_KEYWORD_RULES } from '../src/constants';
import {
  computeTransactionFingerprint,
  exportTransactionsToCsv,
  generateSampleCsvTemplate,
  parseCsvTransactions,
  parseRfc4180Csv,
} from '../src/utils/csv';

describe('Smart CSV Engine (RFC-4180, auto-categorization, export)', () => {
  it('parses RFC-4180 quoted commas, escaped quotes, CRLF, and BOM', () => {
    const raw =
      '\uFEFFDate,Description,Amount\r\n' +
      '2026-12-01,"Whole Foods, ""Flagship"" Store","$142.50"\r\n' +
      '12/04/2026,"Trader Joe\'s #22",89.5';
    const matrix = parseRfc4180Csv(raw);
    expect(matrix).toHaveLength(3);
    expect(matrix[1]?.[1]).toBe('Whole Foods, "Flagship" Store');
    expect(matrix[1]?.[2]).toBe('$142.50');
  });

  it('auto-detects columns, parses YYYY-MM-DD and MM/DD/YYYY, and applies keyword categorization', () => {
    const sampleCsv = generateSampleCsvTemplate();
    const parsed = parseCsvTransactions(sampleCsv, DEFAULT_KEYWORD_RULES);

    expect(parsed.skippedRows).toHaveLength(0);
    expect(parsed.rows).toHaveLength(7);
    expect(parsed.autoCategorizedCount).toBe(6);

    const payroll = parsed.rows.find((r) => r.transaction.description.includes('Payroll'));
    expect(payroll?.transaction.category).toBe('Salary');
    expect(payroll?.transaction.type).toBe('income');

    const shell = parsed.rows.find((r) => r.transaction.description.includes('Shell'));
    expect(shell?.transaction.date).toBe('2026-12-05');
    expect(shell?.transaction.category).toBe('Transportation');
    expect(shell?.transaction.amount).toBe(52.4);

    const rent = parsed.rows.find((r) => r.transaction.description.includes('Rent'));
    expect(rent?.autoCategorized).toBe(false);
    expect(rent?.transaction.category).toBe('Housing');
  });

  it('produces deterministic fingerprints and strict 2-decimal CSV exports', () => {
    const tx = {
      id: 'tx_1',
      date: '2026-12-02',
      type: 'expense' as const,
      category: 'Groceries',
      description: 'Trader Joe, East',
      amount: 42.5,
      account: 'Credit Card',
      notes: 'Note with "quotes"',
    };

    const fp1 = computeTransactionFingerprint(tx);
    const fp2 = computeTransactionFingerprint({ ...tx, description: '  trader joe, east  ' });
    expect(fp1).toBe(fp2);
    expect(fp1).toBe('2026-12-02|expense|groceries|trader joe, east|42.50');

    const exported = exportTransactionsToCsv([tx]);
    expect(exported).toContain(',42.50,');
    expect(exported).toContain('"Trader Joe, East"');
    expect(exported).toContain('"Note with ""quotes"""');
  });
});
