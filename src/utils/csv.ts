import type { Transaction, TransactionType } from '../types';
import { parseCurrencyString, roundMoney } from './currency';
import { normalizeDate } from './date';
import { matchKeywordCategory, shouldAutoCategorize } from './keywords';

export interface DetectedColumns {
  date: number;
  description: number;
  category: number;
  type: number;
  amount: number;
  debit: number;
  credit: number;
  account: number;
  notes: number;
}

export interface ParsedCsvRow {
  rowNumber: number;
  transaction: Omit<Transaction, 'id' | 'updatedAt'>;
  autoCategorized: boolean;
  matchedFromRawCategory: string;
}

export interface CsvParseResult {
  headers: string[];
  columns: DetectedColumns;
  rows: ParsedCsvRow[];
  skippedRows: { rowNumber: number; reason: string }[];
  autoCategorizedCount: number;
}

/**
 * Deterministic fingerprint used for duplicate protection in Merge mode.
 * Format: date|type|category|description|amount (2 decimals)
 */
export function computeTransactionFingerprint(
  tx: Pick<Transaction, 'date' | 'type' | 'category' | 'description' | 'amount'>
): string {
  return [
    tx.date.trim(),
    tx.type.trim().toLowerCase(),
    tx.category.trim().toLowerCase(),
    tx.description.trim().toLowerCase(),
    roundMoney(Math.abs(tx.amount)).toFixed(2),
  ].join('|');
}

/**
 * Full RFC-4180 CSV parser supporting quoted fields, embedded commas, escaped quotes (""),
 * embedded newlines, CRLF/LF endings, and UTF-8 BOM.
 */
export function parseRfc4180Csv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    const next = text[i + 1];

    if (inQuotes) {
      if (char === '"') {
        if (next === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"' && field === '') {
      inQuotes = true;
    } else if (char === ',') {
      currentRow.push(field);
      field = '';
    } else if (char === '\r') {
      if (next === '\n') {
        i += 1;
      }
      currentRow.push(field);
      rows.push(currentRow);
      currentRow = [];
      field = '';
    } else if (char === '\n') {
      currentRow.push(field);
      rows.push(currentRow);
      currentRow = [];
      field = '';
    } else {
      field += char;
    }
  }

  if (field !== '' || currentRow.length > 0) {
    currentRow.push(field);
    rows.push(currentRow);
  }

  return rows.filter((row) => row.some((cell) => cell.trim() !== ''));
}

function findHeaderIndex(normalizedHeaders: string[], candidates: string[]): number {
  // Exact match first
  for (const candidate of candidates) {
    const exact = normalizedHeaders.indexOf(candidate);
    if (exact !== -1) return exact;
  }
  // Substring match fallback
  for (const candidate of candidates) {
    const idx = normalizedHeaders.findIndex((h) => h.includes(candidate));
    if (idx !== -1) return idx;
  }
  return -1;
}

/**
 * Automatically detects common bank & budget CSV column indices.
 */
export function detectCsvColumns(headers: string[]): DetectedColumns {
  const norm = headers.map((h) => h.trim().toLowerCase().replace(/[_-]+/g, ' '));

  return {
    date: findHeaderIndex(norm, ['date', 'transaction date', 'post date', 'posted date', 'trans date']),
    description: findHeaderIndex(norm, [
      'description',
      'merchant',
      'payee',
      'name',
      'memo',
      'title',
    ]),
    category: findHeaderIndex(norm, ['category', 'cat', 'group']),
    type: findHeaderIndex(norm, ['type', 'transaction type', 'dr/cr', 'direction']),
    amount: findHeaderIndex(norm, ['amount', 'value', 'total', 'usd', 'price']),
    debit: findHeaderIndex(norm, ['debit', 'withdrawal', 'outflow', 'charge']),
    credit: findHeaderIndex(norm, ['credit', 'deposit', 'inflow']),
    account: findHeaderIndex(norm, ['account', 'payment method', 'payment', 'card', 'source', 'bank']),
    notes: findHeaderIndex(norm, ['notes', 'note', 'comment', 'comments', 'details']),
  };
}

function inferTypeFromRaw(rawType: string): TransactionType | null {
  const val = rawType.trim().toLowerCase();
  if (!val) return null;
  if (
    val === 'income' ||
    val === 'credit' ||
    val === 'cr' ||
    val === 'deposit' ||
    val === 'inflow' ||
    val === '+'
  ) {
    return 'income';
  }
  if (
    val === 'expense' ||
    val === 'debit' ||
    val === 'dr' ||
    val === 'withdrawal' ||
    val === 'outflow' ||
    val === 'charge' ||
    val === '-'
  ) {
    return 'expense';
  }
  return null;
}

const INCOME_CATEGORY_HINTS = new Set([
  'salary',
  'freelance',
  'bonus',
  'dividends',
  'interest',
  'refund',
  'gift',
  'other income',
  'income',
]);

/**
 * Parses CSV text into validated Transaction candidates with adaptive keyword categorization.
 */
export function parseCsvTransactions(
  csvText: string,
  keywordRules: Record<string, string>
): CsvParseResult {
  const matrix = parseRfc4180Csv(csvText);
  if (matrix.length < 2) {
    return {
      headers: matrix[0] ?? [],
      columns: detectCsvColumns(matrix[0] ?? []),
      rows: [],
      skippedRows: matrix.length === 0 ? [{ rowNumber: 1, reason: 'CSV file is empty' }] : [],
      autoCategorizedCount: 0,
    };
  }

  const headers = matrix[0]!;
  const columns = detectCsvColumns(headers);
  const rows: ParsedCsvRow[] = [];
  const skippedRows: { rowNumber: number; reason: string }[] = [];
  let autoCategorizedCount = 0;

  if (columns.date === -1) {
    skippedRows.push({ rowNumber: 1, reason: 'Missing Date column header' });
    return { headers, columns, rows, skippedRows, autoCategorizedCount };
  }
  if (columns.amount === -1 && columns.debit === -1 && columns.credit === -1) {
    skippedRows.push({ rowNumber: 1, reason: 'Missing Amount (or Debit/Credit) column header' });
    return { headers, columns, rows, skippedRows, autoCategorizedCount };
  }

  for (let i = 1; i < matrix.length; i += 1) {
    const rawRow = matrix[i]!;
    const rowNumber = i + 1;
    const cell = (idx: number): string => (idx >= 0 ? (rawRow[idx] ?? '').trim() : '');

    const dateStr = normalizeDate(cell(columns.date));
    if (!dateStr) {
      skippedRows.push({
        rowNumber,
        reason: `Unrecognized date "${cell(columns.date)}"`,
      });
      continue;
    }

    const description = cell(columns.description) || 'Imported Transaction';
    const rawCategory = cell(columns.category);
    const rawType = cell(columns.type);
    const account = cell(columns.account) || 'Imported';
    const notes = cell(columns.notes);

    let signedAmount: number | null = null;
    let inferredType: TransactionType | null = inferTypeFromRaw(rawType);

    if (columns.amount !== -1 && cell(columns.amount) !== '') {
      signedAmount = parseCurrencyString(cell(columns.amount));
    } else {
      const debitVal = columns.debit !== -1 ? parseCurrencyString(cell(columns.debit)) : null;
      const creditVal = columns.credit !== -1 ? parseCurrencyString(cell(columns.credit)) : null;
      if (creditVal !== null && Math.abs(creditVal) > 0) {
        signedAmount = Math.abs(creditVal);
        inferredType = inferredType ?? 'income';
      } else if (debitVal !== null && Math.abs(debitVal) > 0) {
        signedAmount = -Math.abs(debitVal);
        inferredType = inferredType ?? 'expense';
      }
    }

    if (signedAmount === null) {
      skippedRows.push({ rowNumber, reason: 'Missing or invalid numeric amount' });
      continue;
    }

    const amount = roundMoney(Math.abs(signedAmount));
    if (amount <= 0) {
      skippedRows.push({ rowNumber, reason: 'Amount must be greater than $0.00' });
      continue;
    }

    // Resolve category with longest-keyword-first auto-categorization
    let category = rawCategory;
    let autoCategorized = false;
    if (shouldAutoCategorize(rawCategory)) {
      const matched = matchKeywordCategory(description, keywordRules);
      if (matched) {
        category = matched;
        autoCategorized = true;
        autoCategorizedCount += 1;
      } else {
        category = 'Other';
      }
    }

    // Resolve transaction type if not explicitly provided
    let finalType: TransactionType;
    if (inferredType) {
      finalType = inferredType;
    } else if (signedAmount < 0) {
      finalType = 'expense';
    } else if (INCOME_CATEGORY_HINTS.has(category.trim().toLowerCase())) {
      finalType = 'income';
    } else if (columns.type === -1 && rawCategory === '' && signedAmount > 0) {
      // Positive bank amounts without Type column default to expense unless matched to an income category
      finalType = 'expense';
    } else {
      finalType = 'expense';
    }

    if (finalType === 'income' && category === 'Other') {
      category = 'Other Income';
    }

    rows.push({
      rowNumber,
      transaction: {
        date: dateStr,
        type: finalType,
        category,
        description,
        amount,
        account,
        notes,
      },
      autoCategorized,
      matchedFromRawCategory: rawCategory,
    });
  }

  return {
    headers,
    columns,
    rows,
    skippedRows,
    autoCategorizedCount,
  };
}

function escapeCsvField(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * Exports transactions to RFC-4180 CSV with strict 2-decimal amounts.
 */
export function exportTransactionsToCsv(transactions: readonly Transaction[]): string {
  const header = ['Date', 'Type', 'Category', 'Description', 'Amount', 'Account', 'Notes'];
  const sorted = [...transactions].sort((a, b) => b.date.localeCompare(a.date));
  const lines = [header.join(',')];

  for (const tx of sorted) {
    const row = [
      tx.date,
      tx.type,
      tx.category,
      tx.description,
      roundMoney(Math.abs(tx.amount)).toFixed(2),
      tx.account,
      tx.notes,
    ].map(escapeCsvField);
    lines.push(row.join(','));
  }

  return lines.join('\r\n');
}

/**
 * Generates a realistic sample CSV template containing both categorized and uncategorized rows
 * so users can immediately test automatic keyword categorization and duplicate protection.
 */
export function generateSampleCsvTemplate(): string {
  const rows = [
    ['Date', 'Description', 'Category', 'Type', 'Amount', 'Account', 'Notes'],
    ['2026-12-01', 'Biweekly Payroll Deposit', '', 'income', '3350.00', 'Checking', 'Auto-categorizes as Salary'],
    ['2026-12-02', "Trader Joe's #142", '', 'expense', '118.45', 'Credit Card', 'Auto-categorizes as Groceries'],
    ['2026-12-04', 'Starbucks Reserve', '', 'expense', '12.80', 'Credit Card', 'Auto-categorizes as Dining'],
    ['12/05/2026', 'Shell Gas Station', 'Uncategorized', 'expense', '$52.40', 'Credit Card', 'MM/DD/YYYY + currency symbol'],
    ['2026-12-07', 'Cedar Grove Apartment Rent', 'Housing', 'expense', '1650.00', 'Checking', 'Explicit category preserved'],
    ['2026-12-10', 'Netflix Monthly Plan', 'Other', 'expense', '17.99', 'Credit Card', 'Auto-categorizes as Subscriptions'],
    ['2026-12-12', 'Whole Foods Market, Downtown', '', 'expense', '143.65', 'Credit Card', 'Quoted comma test'],
  ];
  return rows.map((r) => r.map(escapeCsvField).join(',')).join('\r\n');
}
