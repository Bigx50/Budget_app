import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { createSampleState } from '../src/constants';
import { buildFinancialExcelBuffer } from '../src/utils/excelReport';

describe('Excel Financial Summary Report (.xlsx)', () => {
  it('generates a valid 5-sheet workbook with datasets, formulas, and formula-injection protection', async () => {
    const state = createSampleState();
    // Inject a potentially dangerous formula-like merchant description to confirm sanitization
    state.transactions.push({
      id: 'tx_formula_guard',
      date: '2026-12-01',
      type: 'expense',
      category: 'Other',
      description: '=CMD("evil") Merchant',
      amount: 19.95,
      account: 'Card',
      notes: '+SUM(A1:A5)',
    });

    const buffer = await buildFinancialExcelBuffer(state, 'all');
    expect(buffer.byteLength).toBeGreaterThan(5000);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);

    const sheetNames = wb.worksheets.map((ws) => ws.name);
    expect(sheetNames).toEqual([
      'Executive Summary',
      'Monthly Summary',
      'Category Breakdown',
      'Net Worth & Debt',
      'Transactions',
    ]);

    const wsMonthly = wb.getWorksheet('Monthly Summary')!;
    expect(wsMonthly.rowCount).toBeGreaterThanOrEqual(4); // header + months + total row
    const totalRow = wsMonthly.getRow(wsMonthly.rowCount);
    expect(totalRow.getCell(1).value).toBe('ALL-TIME TOTAL');

    const wsTx = wb.getWorksheet('Transactions')!;
    expect(wsTx.rowCount).toBe(state.transactions.length + 1);
    const descriptions = [];
    for (let r = 2; r <= wsTx.rowCount; r += 1) {
      descriptions.push(String(wsTx.getRow(r).getCell(5).value ?? ''));
    }
    expect(descriptions).toContain('\'=CMD("evil") Merchant');

    const wsNw = wb.getWorksheet('Net Worth & Debt')!;
    expect(wsNw.rowCount).toBe(state.netWorthAccounts.length + 2); // header + accounts + summary row
  });
});
