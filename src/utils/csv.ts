import type { Transaction, TransactionType } from '../types';
import { parseCurrencyString, roundMoney } from './currency';
import { normalizeDate } from './date';
import { matchKeywordCategory, shouldAutoCategorize } from './keywords';

export type CsvSignConvention =
  | 'auto'
  | 'bank_signed'
  | 'credit_card_inverted'
  | 'positive_expenses';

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
  rawSignedAmount: number;
}

export interface CsvParseResult {
  headers: string[];
  headerRowIndex: number;
  columns: DetectedColumns;
  detectedSignConvention: Exclude<CsvSignConvention, 'auto'>;
  appliedSignConvention: Exclude<CsvSignConvention, 'auto'>;
  rows: ParsedCsvRow[];
  skippedRows: { rowNumber: number; reason: string }[];
  autoCategorizedCount: number;
}

export interface CsvParseOptions {
  signConvention?: CsvSignConvention;
  columnOverrides?: Partial<DetectedColumns>;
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

function detectDelimiter(sample: string): string {
  const firstLines = sample
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0)
    .slice(0, 8);
  const joined = firstLines.join('\n');
  const counts = {
    ',': (joined.match(/,/g) ?? []).length,
    ';': (joined.match(/;/g) ?? []).length,
    '\t': (joined.match(/\t/g) ?? []).length,
  };
  if (counts['\t'] > counts[','] && counts['\t'] >= firstLines.length) return '\t';
  if (counts[';'] > counts[','] && counts[';'] >= firstLines.length) return ';';
  return ',';
}

/**
 * Full RFC-4180 CSV parser supporting quoted fields, embedded commas/delimiters,
 * escaped quotes (""), embedded newlines, CRLF/LF endings, and UTF-8 BOM.
 */
export function parseRfc4180Csv(input: string, delimiter?: string): string[][] {
  const text = input.replace(/^\uFEFF/, '');
  const sep = delimiter ?? detectDelimiter(text);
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
    } else if (char === sep) {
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

function normalizeHeader(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[_/\\-]+/g, ' ')
    .replace(/\s+/g, ' ');
}

function findColumnByRules(
  normHeaders: string[],
  used: Set<number>,
  exactCandidates: string[],
  regexCandidates: RegExp[] = []
): number {
  for (const candidate of exactCandidates) {
    const idx = normHeaders.findIndex((h, i) => !used.has(i) && h === candidate);
    if (idx !== -1) {
      used.add(idx);
      return idx;
    }
  }
  for (const regex of regexCandidates) {
    const idx = normHeaders.findIndex((h, i) => !used.has(i) && regex.test(h));
    if (idx !== -1) {
      used.add(idx);
      return idx;
    }
  }
  return -1;
}

/**
 * Automatically detects bank & budget CSV column indices without cross-column collisions
 * (e.g., "Location" will NOT match Category, "Credit Amount"/"Debit Amount" map to credit/debit
 * instead of hijacking Amount, and "Account Type" will NOT hijack Transaction Type).
 */
export function detectCsvColumns(headers: string[]): DetectedColumns {
  const norm = headers.map(normalizeHeader);
  const used = new Set<number>();

  // 1. Date (prefer transaction/posting date over statement/export date)
  const date = findColumnByRules(
    norm,
    used,
    [
      'date',
      'transaction date',
      'trans date',
      'posting date',
      'post date',
      'posted date',
      'settled date',
      'effective date',
    ],
    [/\b(?:trans(?:action)?|post(?:ed|ing)?|settled|value)\s+date\b/, /^(?!.*(?:export|statement|birth|due)).*\bdate\b/]
  );

  // 2. Separate Debit & Credit columns BEFORE generic Amount so "Debit Amount"/"Credit Amount" work cleanly!
  // Exclude combined "debit credit" / "credit debit" / "dr cr" indicator columns and "credit card" / "debit card" account columns.
  const isPureDebitHeader = (h: string): boolean =>
    (/\b(?:debit|withdrawal|outflow|charge|spent)s?\b/.test(h) ||
      /\b(?:money|paid)\s+out\b/.test(h)) &&
    !/\b(?:credit|card|type|indicator)\b/.test(h);

  const isPureCreditHeader = (h: string): boolean =>
    (/\b(?:credit|deposit|inflow|received)s?\b/.test(h) ||
      /\b(?:money|paid)\s+in\b/.test(h)) &&
    !/\b(?:debit|card|type|indicator)\b/.test(h);

  let debit = norm.findIndex((h, i) => !used.has(i) && isPureDebitHeader(h));
  let credit = norm.findIndex((h, i) => !used.has(i) && i !== debit && isPureCreditHeader(h));

  if (debit !== -1) used.add(debit);
  if (credit !== -1) used.add(credit);

  // 3. Single Amount column (avoid "balance", "running total", "market value")
  const amount = findColumnByRules(
    norm,
    used,
    ['amount', 'transaction amount', 'amount usd', 'usd', 'net amount', 'value', 'price'],
    [/^(?!.*(?:balance|running|limit|available|market)).*\b(?:amount|usd)\b/]
  );

  // 4. Explicit Type / Dr-Cr / Credit-Debit / Details column (exclude "account type", "card type")
  const type = findColumnByRules(
    norm,
    used,
    [
      'type',
      'transaction type',
      'trans type',
      'tran type',
      'posting type',
      'dr cr',
      'cr dr',
      'debit credit',
      'credit debit',
      'credit or debit',
      'debit or credit',
      'debit credit indicator',
      'credit debit indicator',
      'dc',
      'direction',
      'details',
    ],
    [
      /^(?!.*(?:account|card|product|member)).*\btype\b/,
      /\b(?:debit\s+(?:or\s+)?credit|credit\s+(?:or\s+)?debit)\b/,
      /\b(?:dr\s+cr|cr\s+dr)\b/,
      /\bindicator\b/,
    ]
  );

  // 5. Description / Merchant / Payee (prefer explicit description/merchant/payee over generic "name")
  const description = findColumnByRules(
    norm,
    used,
    [
      'description',
      'merchant',
      'merchant name',
      'payee',
      'memo',
      'original description',
      'title',
      'name',
    ],
    [/\b(?:description|merchant|payee|narrative|particulars)\b/, /^(?!.*account).*\b(?:memo|name)\b/]
  );

  // 6. Category (strict word-boundary match so "Location" / "Classification" NEVER match "cat")
  const category = findColumnByRules(
    norm,
    used,
    ['category', 'cat', 'spending category', 'budget category', 'group'],
    [/\bcategory\b/, /\bcat\b/]
  );

  // 7. Account / Payment Method / Card
  const account = findColumnByRules(
    norm,
    used,
    ['account', 'account name', 'payment method', 'card', 'card name', 'credit card', 'source', 'bank'],
    [/\b(?:account|card|payment\s+method|bank|source)\b/]
  );

  // 8. Notes / Comments
  const notes = findColumnByRules(
    norm,
    used,
    ['notes', 'note', 'comments', 'comment', 'memo', 'extended details'],
    [/\b(?:notes?|comments?|memo)\b/]
  );

  return {
    date,
    description,
    category,
    type,
    amount,
    debit,
    credit,
    account,
    notes,
  };
}

/**
 * Infers columns for headerless bank exports (e.g., Wells Fargo: "08/01/2026","-45.20","*","","STARBUCKS")
 * when row 0 is already transaction data rather than column headers.
 */
function inferHeaderlessColumns(matrix: string[][]): DetectedColumns | null {
  const firstRow = matrix[0];
  if (!firstRow) return null;
  const dateIdx = firstRow.findIndex((c) => normalizeDate(c) !== null);
  const amountIdx = firstRow.findIndex(
    (c, i) => i !== dateIdx && parseCurrencyString(c) !== null
  );
  if (dateIdx === -1 || amountIdx === -1) return null;

  // Pick the column with the strongest alphabetic text across the first 10 rows as description
  const sampleRows = matrix.slice(0, 10);
  const maxCols = Math.max(...sampleRows.map((r) => r.length));
  let descIdx = -1;
  let bestScore = 0;
  for (let col = 0; col < maxCols; col += 1) {
    if (col === dateIdx || col === amountIdx) continue;
    let score = 0;
    for (const row of sampleRows) {
      const val = (row[col] ?? '').trim();
      if (/[a-zA-Z]{2,}/.test(val)) {
        score += val.length;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      descIdx = col;
    }
  }

  return {
    date: dateIdx,
    description: descIdx,
    category: -1,
    type: -1,
    amount: amountIdx,
    debit: -1,
    credit: -1,
    account: -1,
    notes: -1,
  };
}

/**
 * Scans the top rows of a bank export to locate the real header row (handles Bank of America,
 * Wells Fargo, and credit union CSVs that include account-summary preamble lines above the table).
 */
function findHeaderRowIndex(matrix: string[][]): number {
  const limit = Math.min(matrix.length, 12);
  for (let r = 0; r < limit; r += 1) {
    const cols = detectCsvColumns(matrix[r]!);
    const hasDate = cols.date !== -1;
    const hasMoney = cols.amount !== -1 || cols.debit !== -1 || cols.credit !== -1;
    if (hasDate && hasMoney) {
      return r;
    }
  }
  return 0;
}

const INCOME_TYPE_PATTERNS: readonly RegExp[] = [
  /^(?:income|credit|cr|c|dep|deposit|inflow|int|div|\+)$/i,
  /\b(?:deposit|direct\s*dep(?:osit)?|electronic\s*dep(?:osit)?|external\s*dep(?:osit)?|remote\s*dep(?:osit)?|ach\s*credit|eft\s*credit|p2p\s*credit|zelle\s*credit|misc\s*credit|credit\s*memo|incoming\s*wire|funds\s*received|payment\s*received|inflow|income)\b/i,
  /\b(?:refund|return|rebate|reimbursement|cash\s*back|cashback|dividend|interest(?:\s+(?:paid|earned|credit))?|payroll|salary|transfer\s+in)\b/i,
];

const EXPENSE_TYPE_PATTERNS: readonly RegExp[] = [
  /^(?:expense|debit|dr|db|d|wd|w\/d|withdrawal|outflow|charge|sale|purchase|-)$/i,
  /\b(?:debit|withdrawal|outflow|purchase|sale|pos|checkcard|atm\s*withdrawal|fee|service\s*charge|ach\s*debit|misc\s*debit|transfer\s+out)\b/i,
];

/**
 * Recognizes standard and bank-specific transaction Type strings (Chase, BofA, Wells Fargo,
 * Amex, Capital One, Citi, Discover, USAA, Credit Unions).
 */
export function inferTypeFromRaw(rawType: string): TransactionType | null {
  const normalized = rawType.trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (!normalized) return null;

  for (const re of EXPENSE_TYPE_PATTERNS) {
    if (re.test(normalized)) return 'expense';
  }
  for (const re of INCOME_TYPE_PATTERNS) {
    if (re.test(normalized)) return 'income';
  }
  return null;
}

const INCOME_CATEGORY_HINTS = new Set([
  'salary',
  'paycheck',
  'payroll',
  'freelance',
  'bonus',
  'dividend',
  'dividends',
  'interest',
  'interest income',
  'interest earned',
  'refund',
  'refunds',
  'tax refund',
  'reimbursement',
  'cashback',
  'cash back',
  'rebate',
  'gift',
  'deposit',
  'deposits',
  'direct deposit',
  'credit',
  'credits',
  'other income',
  'income',
]);

const INCOME_DESCRIPTION_PATTERNS: readonly RegExp[] = [
  /\b(?:direct\s*dep(?:osit)?|dir\s*dep|electronic\s*dep(?:osit)?|external\s*dep(?:osit)?|remote\s*dep(?:osit)?|payroll|paycheck|salary|ach\s*credit|eft\s*credit|edi\s*pymnts|irs\s*treas|ssa\s*treas|mobile\s*(?:check\s*)?deposit|check\s*deposit|atm\s*deposit|wire\s*(?:in|credit)|incoming\s*wire|online\s*transfer\s+from|zelle\s+(?:payment\s+)?from|zelle\s+credit|venmo\s+cash\s*out|funds\s*received|payment\s*received|tax\s+refund|reimbursement|interest\s+(?:paid|earned|payment|credit)|dividend|cash\s*back|cashback|rebate|refund)\b/i,
];

const EXPENSE_DESCRIPTION_PATTERNS: readonly RegExp[] = [
  /\b(?:purchase|pos\s+debit|atm\s+withdrawal|debit\s+card|check\s*#?\d+|fee|service\s+charge|overdraft)\b/i,
];

const REFUND_OR_CREDIT_DESCRIPTION =
  /\b(?:refund|return|rebate|reimbursement|cash\s*back|cashback|credit\s*adjustment)\b/i;

function looksLikeIncomeCategory(cat: string): boolean {
  const norm = cat.trim().toLowerCase();
  if (!norm) return false;
  if (INCOME_CATEGORY_HINTS.has(norm)) return true;
  return /\b(?:income|salary|payroll|deposit|dividend|refund|reimbursement|interest)\b/i.test(norm);
}

/**
 * Inspects all rows in a single-Amount CSV to auto-detect whether the file uses:
 *  - 'bank_signed': Standard checking/savings export (negative = expense, positive = deposit/income)
 *  - 'credit_card_inverted': Credit card export (positive = purchase/expense, negative = payment/refund/credit)
 *  - 'positive_expenses': All-positive budget CSV without signs (uses Type/Category/Keywords; defaults positive to expense)
 */
function detectFileSignConvention(
  rawRows: string[][],
  columns: DetectedColumns
): Exclude<CsvSignConvention, 'auto'> {
  if (columns.amount === -1) {
    return 'bank_signed';
  }

  let positiveCount = 0;
  let negativeCount = 0;
  let bankSignedEvidence = 0;
  let ccInvertedEvidence = 0;

  for (const row of rawRows) {
    const amt = parseCurrencyString((row[columns.amount] ?? '').trim());
    if (amt === null || amt === 0) continue;

    if (amt > 0) positiveCount += 1;
    else negativeCount += 1;

    const rawType = columns.type >= 0 ? (row[columns.type] ?? '').trim() : '';
    const desc = columns.description >= 0 ? (row[columns.description] ?? '').trim() : '';
    const cat = columns.category >= 0 ? (row[columns.category] ?? '').trim() : '';
    const explicitType = inferTypeFromRaw(rawType);

    const isPaymentType = /\b(?:payment|autopay)\b/i.test(rawType);

    if (explicitType === 'expense') {
      if (amt < 0) bankSignedEvidence += 3;
      else ccInvertedEvidence += 3;
    } else if (explicitType === 'income') {
      if (amt > 0) bankSignedEvidence += 3;
      else ccInvertedEvidence += 3;
    } else if (isPaymentType) {
      if (amt < 0) ccInvertedEvidence += 2;
      else bankSignedEvidence += 1;
    } else {
      if (INCOME_DESCRIPTION_PATTERNS.some((re) => re.test(desc)) || looksLikeIncomeCategory(cat)) {
        if (amt > 0) bankSignedEvidence += 2;
        else ccInvertedEvidence += 2;
      } else if (EXPENSE_DESCRIPTION_PATTERNS.some((re) => re.test(desc))) {
        if (amt < 0) bankSignedEvidence += 2;
        else ccInvertedEvidence += 1;
      }
    }
  }

  // If the file contains no negative numbers at all, amounts are unsigned magnitudes
  if (negativeCount === 0) {
    return 'positive_expenses';
  }

  // If explicit signals strongly indicate Credit Card inverted polarity (+ purchase, - refund/payment)
  if (ccInvertedEvidence > bankSignedEvidence) {
    return 'credit_card_inverted';
  }

  // Heuristic: If there is NO Type column and negativeCount > 0:
  // Typical checking/savings CSV has negative expenses and positive deposits (often majority negative,
  // or mixed with positive deposits). Typical inverted CC CSV has mostly positive charges and a few negative payments/refunds.
  if (bankSignedEvidence === 0 && ccInvertedEvidence === 0 && positiveCount > 0) {
    // Default signed bank convention (- expense, + deposit/income) unless strongly inverted
    return 'bank_signed';
  }

  return 'bank_signed';
}

/**
 * Returns true if a transaction description strongly matches a real-world deposit/income pattern
 * (used by both CSV parsing and the Transactions Ledger "Audit & Fix Deposits" tool).
 */
export function looksLikeDepositDescription(description: string): boolean {
  return INCOME_DESCRIPTION_PATTERNS.some((re) => re.test(description));
}

/**
 * Parses CSV text into validated Transaction candidates with accurate deposit/expense sign detection,
 * separate Debit/Credit column handling, headerless bank CSV support, and word-boundary categorization.
 */
export function parseCsvTransactions(
  csvText: string,
  keywordRules: Record<string, string>,
  options?: CsvParseOptions
): CsvParseResult {
  const matrix = parseRfc4180Csv(csvText);
  if (matrix.length === 0) {
    return {
      headers: [],
      headerRowIndex: 0,
      columns: detectCsvColumns([]),
      detectedSignConvention: 'bank_signed',
      appliedSignConvention: 'bank_signed',
      rows: [],
      skippedRows: [{ rowNumber: 1, reason: 'CSV file is empty' }],
      autoCategorizedCount: 0,
    };
  }

  let headerRowIndex = findHeaderRowIndex(matrix);
  let headers = matrix[headerRowIndex]!;
  let detectedColumns = detectCsvColumns(headers);
  let dataRows = matrix.slice(headerRowIndex + 1);

  // Headerless bank CSV support (e.g., Wells Fargo): row 0 contains a date + amount instead of column titles
  if (
    detectedColumns.date === -1 &&
    detectedColumns.amount === -1 &&
    detectedColumns.debit === -1 &&
    detectedColumns.credit === -1
  ) {
    const inferred = inferHeaderlessColumns(matrix);
    if (inferred) {
      headerRowIndex = -1;
      const colCount = Math.max(...matrix.slice(0, 10).map((r) => r.length));
      headers = Array.from({ length: colCount }, (_, i) => `Column ${i + 1}`);
      detectedColumns = inferred;
      dataRows = matrix;
    }
  }

  const columns: DetectedColumns = {
    ...detectedColumns,
    ...(options?.columnOverrides ?? {}),
  };
  const detectedSignConvention = detectFileSignConvention(dataRows, columns);
  const appliedSignConvention: Exclude<CsvSignConvention, 'auto'> =
    options?.signConvention && options.signConvention !== 'auto'
      ? options.signConvention
      : detectedSignConvention;

  const rows: ParsedCsvRow[] = [];
  const skippedRows: { rowNumber: number; reason: string }[] = [];
  let autoCategorizedCount = 0;

  if (columns.date === -1) {
    skippedRows.push({ rowNumber: headerRowIndex + 1, reason: 'Missing Date column header' });
    return {
      headers,
      headerRowIndex,
      columns,
      detectedSignConvention,
      appliedSignConvention,
      rows,
      skippedRows,
      autoCategorizedCount,
    };
  }

  if (columns.amount === -1 && columns.debit === -1 && columns.credit === -1) {
    skippedRows.push({
      rowNumber: headerRowIndex + 1,
      reason: 'Missing Amount (or Debit/Credit) column header',
    });
    return {
      headers,
      headerRowIndex,
      columns,
      detectedSignConvention,
      appliedSignConvention,
      rows,
      skippedRows,
      autoCategorizedCount,
    };
  }

  const hasSplitDebitCredit = columns.debit !== -1 && columns.credit !== -1;
  const isManualSignOverride =
    options?.signConvention !== undefined && options.signConvention !== 'auto';

  // Detect whether banks format split Debit column entries as negative numbers (e.g., Debit = -45.20)
  let debitNegCount = 0;
  let debitPosCount = 0;
  if (columns.debit !== -1) {
    for (const row of dataRows) {
      const val = parseCurrencyString((row[columns.debit] ?? '').trim());
      if (val !== null && val !== 0) {
        if (val < 0) debitNegCount += 1;
        else debitPosCount += 1;
      }
    }
  }
  const debitColumnUsesNegatives = debitNegCount > debitPosCount;

  for (let i = 0; i < dataRows.length; i += 1) {
    const rawRow = dataRows[i]!;
    const rowNumber = headerRowIndex + i + 2;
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
    let fromSplitColumns = false;

    const readSplitDebitCredit = (): void => {
      const debitVal = columns.debit !== -1 ? parseCurrencyString(cell(columns.debit)) : null;
      const creditVal = columns.credit !== -1 ? parseCurrencyString(cell(columns.credit)) : null;

      if (creditVal !== null && Math.abs(creditVal) > 0) {
        fromSplitColumns = true;
        signedAmount = creditVal;
        inferredType = inferredType ?? (creditVal < 0 ? 'expense' : 'income');
      } else if (debitVal !== null && Math.abs(debitVal) > 0) {
        fromSplitColumns = true;
        if (debitColumnUsesNegatives) {
          // Bank exports debits as negative values (e.g. -45.20 = expense, +45.20 = reversal/credit)
          signedAmount = debitVal;
          inferredType = inferredType ?? (debitVal < 0 ? 'expense' : 'income');
        } else {
          // Bank exports debits as positive values (e.g. 45.20 = expense, -45.20 = refund/credit)
          signedAmount = debitVal > 0 ? -debitVal : Math.abs(debitVal);
          inferredType = inferredType ?? (debitVal < 0 ? 'income' : 'expense');
        }
      } else if (debitVal === 0 || creditVal === 0) {
        signedAmount = 0;
      }
    };

    if (hasSplitDebitCredit) {
      readSplitDebitCredit();
      if (signedAmount === null && columns.amount !== -1 && cell(columns.amount) !== '') {
        signedAmount = parseCurrencyString(cell(columns.amount));
      }
    } else if (columns.amount !== -1 && cell(columns.amount) !== '') {
      signedAmount = parseCurrencyString(cell(columns.amount));
    } else {
      readSplitDebitCredit();
    }

    if (signedAmount === null) {
      skippedRows.push({
        rowNumber,
        reason: `Missing or invalid numeric amount ("${cell(columns.amount) || cell(columns.debit) || cell(columns.credit)}")`,
      });
      continue;
    }

    const amount = roundMoney(Math.abs(signedAmount));
    if (amount <= 0) {
      skippedRows.push({ rowNumber, reason: 'Amount must be greater than $0.00' });
      continue;
    }

    // Step 1: Resolve finalType
    // When user explicitly overrides signConvention on a single-Amount CSV, honor their explicit sign rule directly
    let finalType: TransactionType;
    if (
      isManualSignOverride &&
      !fromSplitColumns &&
      (appliedSignConvention === 'bank_signed' || appliedSignConvention === 'credit_card_inverted')
    ) {
      finalType =
        appliedSignConvention === 'bank_signed'
          ? signedAmount < 0
            ? 'expense'
            : 'income'
          : signedAmount < 0
            ? 'income'
            : 'expense';
    } else if (inferredType) {
      finalType = inferredType;
    } else if (!fromSplitColumns && appliedSignConvention === 'bank_signed') {
      // Standard Bank CSV: negative = expense, positive = deposit/income!
      finalType = signedAmount < 0 ? 'expense' : 'income';
    } else if (!fromSplitColumns && appliedSignConvention === 'credit_card_inverted') {
      // Credit Card CSV: negative = refund/payment/credit, positive = purchase/expense!
      finalType = signedAmount < 0 ? 'income' : 'expense';
    } else {
      // Unsigned positive CSV without Type column: check category & description hints
      if (signedAmount < 0) {
        finalType = 'expense';
      } else if (
        looksLikeIncomeCategory(rawCategory) ||
        INCOME_DESCRIPTION_PATTERNS.some((re) => re.test(description))
      ) {
        finalType = 'income';
      } else {
        const kwHint = matchKeywordCategory(description, keywordRules);
        finalType = kwHint && looksLikeIncomeCategory(kwHint) ? 'income' : 'expense';
      }
    }

    // Step 2: Resolve category with refund awareness & word-boundary keyword matching
    let category = rawCategory;
    let autoCategorized = false;

    if (shouldAutoCategorize(rawCategory)) {
      // If this row is an income/refund (e.g., "AMAZON.COM REFUND" +$49.99), prioritize Refund over Shopping!
      if (finalType === 'income' && REFUND_OR_CREDIT_DESCRIPTION.test(description)) {
        category = 'Refund';
        autoCategorized = true;
        autoCategorizedCount += 1;
      } else {
        const matched = matchKeywordCategory(description, keywordRules);
        // Prevent an expense-only keyword (like "amazon" -> Shopping) from mislabeling a clear deposit
        if (matched && !(finalType === 'income' && !looksLikeIncomeCategory(matched))) {
          category = matched;
          autoCategorized = true;
          autoCategorizedCount += 1;
        } else {
          category = finalType === 'income' ? 'Other Income' : 'Other';
        }
      }
    } else if (finalType === 'income' && category.toLowerCase() === 'other') {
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
      rawSignedAmount: signedAmount,
    });
  }

  return {
    headers,
    headerRowIndex,
    columns,
    detectedSignConvention,
    appliedSignConvention,
    rows,
    skippedRows,
    autoCategorizedCount,
  };
}

function escapeCsvField(value: string, sanitizeFormula = false): string {
  let out = value;
  if (sanitizeFormula && /^[=+\-@\t\r]/.test(out)) {
    out = `'${out}`;
  }
  if (/[",\r\n]/.test(out)) {
    return `"${out.replace(/"/g, '""')}"`;
  }
  return out;
}

/**
 * Exports transactions to RFC-4180 CSV with strict 2-decimal amounts and formula-injection safety.
 */
export function exportTransactionsToCsv(transactions: readonly Transaction[]): string {
  const header = ['Date', 'Type', 'Category', 'Description', 'Amount', 'Account', 'Notes'];
  const sorted = [...transactions].sort((a, b) => b.date.localeCompare(a.date));
  const lines = [header.join(',')];

  for (const tx of sorted) {
    const row = [
      escapeCsvField(tx.date),
      escapeCsvField(tx.type),
      escapeCsvField(tx.category, true),
      escapeCsvField(tx.description, true),
      roundMoney(Math.abs(tx.amount)).toFixed(2),
      escapeCsvField(tx.account, true),
      escapeCsvField(tx.notes, true),
    ];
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
  return rows.map((r) => r.map((c) => escapeCsvField(c)).join(',')).join('\r\n');
}
