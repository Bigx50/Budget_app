import { describe, expect, it } from 'vitest';
import { DEFAULT_KEYWORD_RULES } from '../src/constants';
import { computePeriodSummary } from '../src/utils/calculations';
import {
  computeTransactionFingerprint,
  exportTransactionsToCsv,
  generateSampleCsvTemplate,
  looksLikeDepositDescription,
  parseCsvTransactions,
  parseRfc4180Csv,
} from '../src/utils/csv';

describe('Smart CSV Engine (RFC-4180, real bank/CC sign conventions, auto-categorization, export)', () => {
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

  it('classifies positive deposits as INCOME (positive cashflow) in standard signed bank CSVs without a Type column', () => {
    const bankCsv = [
      'Date,Description,Amount',
      '2026-12-01,ZELLE PAYMENT FROM ALICE,500.00',
      '2026-12-02,VENMO CASHOUT,125.00',
      '2026-12-03,ACME CORP DIR DEP,2500.00',
      '2026-12-04,AMAZON.COM REFUND,49.99',
      '2026-12-05,TRADER JOE\'S,-64.20',
      '2026-12-06,ZELLE FROM PARENT,200.00',
    ].join('\n');

    const parsed = parseCsvTransactions(bankCsv, DEFAULT_KEYWORD_RULES);
    expect(parsed.detectedSignConvention).toBe('bank_signed');
    expect(parsed.rows).toHaveLength(6);

    const byDesc = (needle: string) =>
      parsed.rows.find((r) => r.transaction.description.includes(needle))!.transaction;

    expect(byDesc('ALICE').type).toBe('income');
    expect(byDesc('VENMO').type).toBe('income');
    expect(byDesc('ACME').type).toBe('income');
    expect(byDesc('ACME').category).toBe('Salary');
    expect(byDesc('AMAZON.COM REFUND').type).toBe('income');
    expect(byDesc('AMAZON.COM REFUND').category).toBe('Refund');
    expect(byDesc('PARENT').type).toBe('income');
    expect(byDesc('PARENT').category).not.toBe('Housing'); // "rent" inside "parent" must NOT match
    expect(byDesc('TRADER JOE').type).toBe('expense');
    expect(byDesc('TRADER JOE').category).toBe('Groceries');

    const summary = computePeriodSummary(
      parsed.rows.map((r, i) => ({ ...r.transaction, id: `tx_${i}` }))
    );
    expect(summary.totalIncome).toBe(3374.99);
    expect(summary.totalExpenses).toBe(64.2);
    expect(summary.netCashFlow).toBe(3310.79);
  });

  it('handles Chase Checking CSV (Details=CREDIT, Type=ACH_CREDIT) and Chase CC Returns cleanly', () => {
    const chaseChecking = [
      'Details,Posting Date,Description,Amount,Type,Balance,Check or Slip #',
      'CREDIT,12/01/2026,"ACME CORP DIR DEP",2500.00,ACH_CREDIT,7500.00,',
      'DEBIT,12/02/2026,"STARBUCKS STORE 123",-8.75,DEBIT_CARD,7491.25,',
    ].join('\n');
    const c1 = parseCsvTransactions(chaseChecking, DEFAULT_KEYWORD_RULES);
    expect(c1.rows[0]?.transaction.type).toBe('income');
    expect(c1.rows[0]?.transaction.amount).toBe(2500);
    expect(c1.rows[1]?.transaction.type).toBe('expense');
    expect(c1.rows[1]?.transaction.amount).toBe(8.75);

    const chaseCC = [
      'Transaction Date,Post Date,Description,Category,Type,Amount,Memo',
      '12/03/2026,12/04/2026,AMAZON MKTPLACE,Shopping,Return,42.50,',
      '12/04/2026,12/05/2026,TARGET,Shopping,Sale,-30.00,',
    ].join('\n');
    const c2 = parseCsvTransactions(chaseCC, DEFAULT_KEYWORD_RULES);
    expect(c2.rows[0]?.transaction.type).toBe('income');
    expect(c2.rows[1]?.transaction.type).toBe('expense');
  });

  it('detects credit-card inverted polarity (+ purchase, - refund/payment) and respects manual override', () => {
    const amexCsv = [
      'Date,Description,Category,Type,Amount',
      '2026-12-01,WHOLE FOODS MARKET,Groceries,Sale,112.40',
      '2026-12-03,TARGET STORE,Shopping,Sale,48.00',
      '2026-12-05,AMAZON REFUND,Refund,Return,-22.50',
    ].join('\n');

    const parsed = parseCsvTransactions(amexCsv, DEFAULT_KEYWORD_RULES);
    expect(parsed.detectedSignConvention).toBe('credit_card_inverted');
    expect(parsed.rows[0]?.transaction.type).toBe('expense');
    expect(parsed.rows[1]?.transaction.type).toBe('expense');
    expect(parsed.rows[2]?.transaction.type).toBe('income');
  });

  it('handles separate Credit Amount and Debit Amount columns including 0.00 placeholders without skipping rows', () => {
    const splitCsv = [
      'Date,Description,Credit Amount,Debit Amount',
      '2026-12-01,CLIENT WIRE TRANSFER,3000.00,0.00',
      '2026-12-02,SAFEWAY GROCERIES,0.00,84.50',
      '2026-12-03,MOBILE CHECK DEPOSIT,450.25,',
    ].join('\n');

    const parsed = parseCsvTransactions(splitCsv, DEFAULT_KEYWORD_RULES);
    expect(parsed.skippedRows).toHaveLength(0);
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.rows[0]?.transaction.type).toBe('income');
    expect(parsed.rows[0]?.transaction.amount).toBe(3000);
    expect(parsed.rows[1]?.transaction.type).toBe('expense');
    expect(parsed.rows[1]?.transaction.amount).toBe(84.5);
    expect(parsed.rows[2]?.transaction.type).toBe('income');
    expect(parsed.rows[2]?.transaction.amount).toBe(450.25);
  });

  it('avoids header collisions (Location != Category, Account Type != Type) and skips bank metadata preambles', () => {
    const preambleCsv = [
      'Account Summary,,',
      'Beginning Balance,"$5,000.00",',
      '',
      'Date,Account Type,Description,Location,Amount',
      '2026-12-01,Checking,TRADER JOE\'S #142,SEATTLE WA,-75.40',
      '2026-12-02,Checking,ZELLE FROM BOB,ONLINE,150.00',
    ].join('\n');

    const parsed = parseCsvTransactions(preambleCsv, DEFAULT_KEYWORD_RULES);
    expect(parsed.headerRowIndex).toBe(2);
    expect(parsed.columns.category).toBe(-1); // "Location" must NOT match Category
    expect(parsed.columns.type).toBe(-1); // "Account Type" must NOT match Type
    expect(parsed.rows[0]?.transaction.category).toBe('Groceries');
    expect(parsed.rows[0]?.transaction.type).toBe('expense');
    expect(parsed.rows[1]?.transaction.type).toBe('income');
  });

  it('auto-detects sample template columns, YYYY-MM-DD & MM/DD/YYYY, and keyword categorization', () => {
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
  });

  it('produces deterministic fingerprints, strict 2-decimal exports, and neutralizes CSV formula injection', () => {
    const tx = {
      id: 'tx_1',
      date: '2026-12-02',
      type: 'expense' as const,
      category: 'Groceries',
      description: '=HYPERLINK("bad"), Trader Joe',
      amount: 42.5,
      account: 'Credit Card',
      notes: 'Note with "quotes"',
    };

    const fp1 = computeTransactionFingerprint(tx);
    const fp2 = computeTransactionFingerprint({
      ...tx,
      description: '  =hyperlink("bad"), trader joe  ',
    });
    expect(fp1).toBe(fp2);

    const exported = exportTransactionsToCsv([tx]);
    expect(exported).toContain(',42.50,');
    expect(exported).toContain('"\'=HYPERLINK(""bad""), Trader Joe"');
    expect(exported).toContain('"Note with ""quotes"""');
  });

  it('handles negative values inside a split Debit column as expenses and honors manual signConvention overrides', () => {
    const negDebitCsv = [
      'Date,Description,Debit,Credit',
      '2026-10-01,WHOLE FOODS MARKET,-94.50,',
      '2026-10-02,SHELL STATION,-42.10,',
      '2026-10-03,ELECTRONIC DEPOSIT PAYROLL,,2850.00',
    ].join('\n');

    const splitParsed = parseCsvTransactions(negDebitCsv, DEFAULT_KEYWORD_RULES);
    expect(splitParsed.rows[0]?.transaction.type).toBe('expense');
    expect(splitParsed.rows[1]?.transaction.type).toBe('expense');
    expect(splitParsed.rows[2]?.transaction.type).toBe('income');

    // Manual signConvention override must govern single-Amount rows cleanly
    const overrideCsv = [
      'Date,Description,Type,Amount',
      '2026-10-05,ACME PAYROLL,Debit,2500.00',
      '2026-10-06,COFFEE SHOP,Debit,-6.50',
    ].join('\n');
    const overridden = parseCsvTransactions(overrideCsv, DEFAULT_KEYWORD_RULES, {
      signConvention: 'bank_signed',
    });
    expect(overridden.rows[0]?.transaction.type).toBe('income');
    expect(overridden.rows[1]?.transaction.type).toBe('expense');
  });

  it('parses headerless Wells Fargo CSVs, Credit/Debit C/D codes, and Money In/Out columns', () => {
    const headerlessWellsFargo = [
      '"08/01/2026","-45.20","*","","STARBUCKS #104"',
      '"08/02/2026","2500.00","*","","ACME PAYROLL DIR DEP"',
    ].join('\n');
    const wf = parseCsvTransactions(headerlessWellsFargo, DEFAULT_KEYWORD_RULES);
    expect(wf.headerRowIndex).toBe(-1);
    expect(wf.skippedRows).toHaveLength(0);
    expect(wf.rows).toHaveLength(2);
    expect(wf.rows[0]?.transaction.date).toBe('2026-08-01');
    expect(wf.rows[0]?.transaction.type).toBe('expense');
    expect(wf.rows[0]?.transaction.description).toBe('STARBUCKS #104');
    expect(wf.rows[1]?.transaction.type).toBe('income');
    expect(wf.rows[1]?.transaction.amount).toBe(2500);
    expect(wf.rows[1]?.transaction.category).toBe('Salary');

    const cdCsv = [
      'Date,Description,Credit/Debit,Amount',
      '"Aug 10, 2026",DIRECT DEPOSIT PAYROLL,C,3100.00',
      '11-Aug-2026,SAFEWAY MARKET,D,92.40',
      '"Aug 12, 2026",ATM CASH,WD,60.00',
      '"Aug 13, 2026",SAVINGS INTEREST,INT,4.25',
    ].join('\n');
    const cd = parseCsvTransactions(cdCsv, DEFAULT_KEYWORD_RULES);
    expect(cd.skippedRows).toHaveLength(0);
    expect(cd.rows.map((r) => r.transaction.type)).toEqual([
      'income',
      'expense',
      'expense',
      'income',
    ]);

    const ukBankCsv = [
      'Date,Description,Money Out,Money In',
      '2026-08-15,EMPLOYER PAYROLL,,2400.00',
      '2026-08-16,LOCAL GROCERY,58.10,',
    ].join('\n');
    const uk = parseCsvTransactions(ukBankCsv, DEFAULT_KEYWORD_RULES);
    expect(uk.rows[0]?.transaction.type).toBe('income');
    expect(uk.rows[0]?.transaction.amount).toBe(2400);
    expect(uk.rows[1]?.transaction.type).toBe('expense');
    expect(uk.rows[1]?.transaction.amount).toBe(58.1);
  });

  it('detects likely deposit descriptions for the Transactions Ledger deposit audit tool', () => {
    expect(looksLikeDepositDescription('ACME CORP DIRECT DEP')).toBe(true);
    expect(looksLikeDepositDescription('ZELLE PAYMENT FROM ALICE')).toBe(true);
    expect(looksLikeDepositDescription('AMAZON.COM REFUND')).toBe(true);
    expect(looksLikeDepositDescription('TRADER JOES #102')).toBe(false);
    expect(looksLikeDepositDescription('SHELL OIL 57442')).toBe(false);
  });
});
