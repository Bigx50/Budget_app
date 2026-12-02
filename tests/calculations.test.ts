import { describe, expect, it } from 'vitest';
import type { NetWorthAccount, Transaction } from '../src/types';
import {
  computeBudgetStats,
  computeCreditUtilization,
  computeMonthlyCashFlowSeries,
  computeMonthOverMonthComparison,
  computeMonthPaceInfo,
  computeNetWorthSummary,
  computePeriodSummary,
  computeSmartInsights,
  computeSpendingPatterns,
  detectRecurringExpenses,
  formatExpenseOfIncomeDisplay,
  formatSavingsRateDisplay,
  getPreviousMonthKey,
} from '../src/utils/calculations';

describe('financial calculations & zero-denominator guards', () => {
  it('guards zero income cleanly without NaN or Infinity', () => {
    const expensesOnly: Transaction[] = [
      {
        id: '1',
        date: '2026-12-01',
        type: 'expense',
        category: 'Groceries',
        description: 'Market',
        amount: 55.25,
        account: 'Card',
        notes: '',
      },
    ];
    const summary = computePeriodSummary(expensesOnly);
    expect(summary.totalIncome).toBe(0);
    expect(summary.totalExpenses).toBe(55.25);
    expect(summary.netCashFlow).toBe(-55.25);
    expect(summary.savingsRatePct).toBe(0);
    expect(summary.expenseOfIncomePct).toBe(0);
  });

  it('computes net cash flow and savings rate accurately', () => {
    const txs: Transaction[] = [
      {
        id: '1',
        date: '2026-12-01',
        type: 'income',
        category: 'Salary',
        description: 'Payroll',
        amount: 4000,
        account: 'Checking',
        notes: '',
      },
      {
        id: '2',
        date: '2026-12-02',
        type: 'expense',
        category: 'Housing',
        description: 'Rent',
        amount: 1600,
        account: 'Checking',
        notes: '',
      },
      {
        id: '3',
        date: '2026-12-05',
        type: 'expense',
        category: 'Dining',
        description: 'Ramen',
        amount: 400,
        account: 'Card',
        notes: '',
      },
    ];
    const summary = computePeriodSummary(txs);
    expect(summary.totalIncome).toBe(4000);
    expect(summary.totalExpenses).toBe(2000);
    expect(summary.netCashFlow).toBe(2000);
    expect(summary.savingsRatePct).toBe(50);
    expect(summary.expenseOfIncomePct).toBe(50);
  });

  it('computes Net Worth, Retirement Total (401k + Roth + Traditional + Fund), Debt-to-Asset, and Credit Utilization', () => {
    const accounts: NetWorthAccount[] = [
      {
        id: 'a1',
        group: 'asset',
        subtype: '401(k)',
        name: 'Employer 401(k)',
        balance: 48500,
        apr: 7.2,
        limit: 0,
        notes: '',
      },
      {
        id: 'a2',
        group: 'asset',
        subtype: 'Roth IRA',
        name: 'Roth',
        balance: 20000.5,
        apr: 7.5,
        limit: 0,
        notes: '',
      },
      {
        id: 'a3',
        group: 'asset',
        subtype: 'Retirement Fund',
        name: 'Rollover',
        balance: 10000,
        apr: 6.5,
        limit: 0,
        notes: '',
      },
      {
        id: 'a4',
        group: 'asset',
        subtype: 'Traditional IRA',
        name: 'Trad IRA',
        balance: 1500,
        apr: 6.0,
        limit: 0,
        notes: '',
      },
      {
        id: 'a5',
        group: 'asset',
        subtype: 'Checking / Cash',
        name: 'Checking',
        balance: 20000,
        apr: 0.1,
        limit: 0,
        notes: '',
      },
      {
        id: 'l1',
        group: 'liability',
        subtype: 'Credit Card',
        name: 'Rewards Card',
        balance: 2000,
        apr: 21.99,
        limit: 8000,
        notes: '',
      },
      {
        id: 'l2',
        group: 'liability',
        subtype: 'Auto Loan',
        name: 'Car Loan',
        balance: 8000,
        apr: 4.5,
        limit: 0,
        notes: '',
      },
    ];

    const nw = computeNetWorthSummary(accounts);
    expect(nw.totalAssets).toBe(100000.5);
    expect(nw.totalLiabilities).toBe(10000);
    expect(nw.netWorth).toBe(90000.5);
    expect(nw.retirementTotal).toBe(80000.5);
    expect(nw.checkingTotal).toBe(20000);
    expect(nw.savingsTotal).toBe(0);
    expect(nw.cashTotal).toBe(20000);
    expect(nw.debtToAssetRatioPct).toBe(10);

    // Explicit Checking + Savings accounts roll up cleanly
    const cashNw = computeNetWorthSummary([
      {
        id: 'c1',
        group: 'asset',
        subtype: 'Checking',
        name: 'Current Checking',
        balance: 3250.4,
        apr: 0,
        limit: 0,
        notes: '',
      },
      {
        id: 's1',
        group: 'asset',
        subtype: 'Savings',
        name: 'Current Savings',
        balance: 11749.6,
        apr: 4.25,
        limit: 0,
        notes: '',
      },
    ]);
    expect(cashNw.checkingTotal).toBe(3250.4);
    expect(cashNw.savingsTotal).toBe(11749.6);
    expect(cashNw.cashTotal).toBe(15000);
    expect(cashNw.totalAssets).toBe(15000);
    expect(cashNw.netWorth).toBe(15000);

    expect(computeCreditUtilization(accounts[5]!)).toBe(25);
    expect(computeCreditUtilization(accounts[6]!)).toBeNull();
    expect(computeNetWorthSummary([]).debtToAssetRatioPct).toBeNull();
  });

  it('classifies monthly category budgets into On Track, Near Limit, and Over Budget', () => {
    const txs: Transaction[] = [
      {
        id: '1',
        date: '2026-12-01',
        type: 'expense',
        category: 'Groceries',
        description: 'TJ',
        amount: 300,
        account: 'Card',
        notes: '',
      },
      {
        id: '2',
        date: '2026-12-02',
        type: 'expense',
        category: 'Dining',
        description: 'Sushi',
        amount: 255,
        account: 'Card',
        notes: '',
      },
      {
        id: '3',
        date: '2026-12-03',
        type: 'expense',
        category: 'Shopping',
        description: 'Coat',
        amount: 240,
        account: 'Card',
        notes: '',
      },
    ];
    const budgets = { Groceries: 500, Dining: 300, Shopping: 200 };
    const stats = computeBudgetStats(txs, budgets, ['Groceries', 'Dining', 'Shopping']);

    expect(stats.onTrackCount).toBe(1);
    expect(stats.nearLimitCount).toBe(1);
    expect(stats.overBudgetCount).toBe(1);
    expect(stats.totalLimit).toBe(1000);
    expect(stats.totalSpent).toBe(795);
    expect(stats.totalRemaining).toBe(205);

    const insights = computeSmartInsights(txs, txs, budgets);
    expect(insights.topCategory?.category).toBe('Groceries');
    expect(insights.budgetHealth.tone).toBe('danger');
    expect(insights.budgetHealth.kaomoji).toBe('(╥﹏╥)');
  });

  it('distinguishes weekday vs weekend spending patterns', () => {
    const txs: Transaction[] = [
      {
        id: '1',
        date: '2026-12-05', // Saturday
        type: 'expense',
        category: 'Dining',
        description: 'Dinner',
        amount: 120,
        account: 'Card',
        notes: '',
      },
      {
        id: '2',
        date: '2026-12-07', // Monday
        type: 'expense',
        category: 'Groceries',
        description: 'Shop',
        amount: 45,
        account: 'Card',
        notes: '',
      },
    ];
    const { byWeekday, dailyTrend } = computeSpendingPatterns(txs);
    const sat = byWeekday.find((d) => d.fullName === 'Saturday');
    const mon = byWeekday.find((d) => d.fullName === 'Monday');
    expect(sat?.isWeekend).toBe(true);
    expect(sat?.amount).toBe(120);
    expect(mon?.isWeekend).toBe(false);
    expect(mon?.amount).toBe(45);
    expect(dailyTrend).toHaveLength(2);
  });

  it('flags $1,000.40 / $1,000.00 as over_budget using exact cents and guards -0.0% / $0-asset debt ratio', () => {
    const txs: Transaction[] = [
      {
        id: '1',
        date: '2026-12-01',
        type: 'income',
        category: 'Salary',
        description: 'Pay',
        amount: 1000,
        account: 'Checking',
        notes: '',
      },
      {
        id: '2',
        date: '2026-12-02',
        type: 'expense',
        category: 'Groceries',
        description: 'Shop',
        amount: 1000.4,
        account: 'Card',
        notes: '',
      },
    ];
    const summary = computePeriodSummary(txs);
    expect(Object.is(summary.savingsRatePct, -0)).toBe(false);
    expect(summary.savingsRatePct).toBe(0);

    const budget = computeBudgetStats(txs, { Groceries: 1000 }, ['Groceries']);
    expect(budget.rows[0]?.status).toBe('over_budget');
    expect(budget.overBudgetCount).toBe(1);

    // Zero assets with liabilities -> null ratio (not a false 100.0%)
    const debtOnly = computeNetWorthSummary([
      {
        id: 'd1',
        group: 'liability',
        subtype: 'Student Loan',
        name: 'Loan',
        balance: 5000,
        apr: 4.5,
        limit: 0,
        notes: '',
      },
    ]);
    expect(debtOnly.debtToAssetRatioPct).toBeNull();
  });

  it('formats extreme deficit ratios cleanly (<-100% and 345× income instead of -34425.6%)', () => {
    const summary = computePeriodSummary([
      {
        id: '1',
        date: '2026-10-01',
        type: 'income',
        category: 'Refund',
        description: 'Small credit',
        amount: 29.94,
        account: 'Card',
        notes: '',
      },
      {
        id: '2',
        date: '2026-10-02',
        type: 'expense',
        category: 'Other',
        description: 'Monthly spend',
        amount: 10336.96,
        account: 'Card',
        notes: '',
      },
    ]);
    expect(formatSavingsRateDisplay(summary).text).toBe('<-100%');
    expect(formatExpenseOfIncomeDisplay(summary)).toBe('345× income');
  });

  it('returns em-dash savings rate when expenses exist with $0 income, and tracks per-month counts', () => {
    const emptySummary = computePeriodSummary([]);
    expect(formatSavingsRateDisplay(emptySummary).text).toBe('0.0%');

    const augOutflowsOnly: Transaction[] = [
      {
        id: 'a1',
        date: '2026-08-05',
        type: 'expense',
        category: 'Housing',
        description: 'Rent',
        amount: 2000,
        account: 'Checking',
        notes: '',
      },
      {
        id: 'a2',
        date: '2026-08-10',
        type: 'expense',
        category: 'Dining',
        description: 'Ramen',
        amount: 42.5,
        account: 'Card',
        notes: '',
      },
    ];
    const augSummary = computePeriodSummary(augOutflowsOnly);
    expect(formatSavingsRateDisplay(augSummary).text).toBe('—');

    const multiMonth: Transaction[] = [
      ...augOutflowsOnly,
      {
        id: 's1',
        date: '2026-09-01',
        type: 'income',
        category: 'Salary',
        description: 'Payroll',
        amount: 4500,
        account: 'Checking',
        notes: '',
      },
      {
        id: 's2',
        date: '2026-09-03',
        type: 'expense',
        category: 'Groceries',
        description: 'Market',
        amount: 250,
        account: 'Card',
        notes: '',
      },
    ];
    const series = computeMonthlyCashFlowSeries(multiMonth);
    expect(series).toHaveLength(2);
    expect(series[0]).toEqual({
      monthKey: '2026-08',
      income: 0,
      expenses: 2042.5,
      net: -2042.5,
      incomeCount: 0,
      expenseCount: 2,
    });
    expect(series[1]).toEqual({
      monthKey: '2026-09',
      income: 4500,
      expenses: 250,
      net: 4250,
      incomeCount: 1,
      expenseCount: 1,
    });
  });

  it('computes Month-over-Month deltas, month pace, and auto-detects recurring bills accurately', () => {
    expect(getPreviousMonthKey('2026-01')).toBe('2025-12');
    expect(getPreviousMonthKey('2026-12')).toBe('2026-11');

    const pace = computeMonthPaceInfo('2026-12', '2026-12-15');
    expect(pace.isCurrentMonth).toBe(true);
    expect(pace.dayOfMonth).toBe(15);
    expect(pace.daysInMonth).toBe(31);
    expect(pace.daysRemaining).toBe(17);
    expect(pace.pacePct).toBe(48.4);

    const txs: Transaction[] = [
      { id: '1', date: '2026-11-01', type: 'income', category: 'Salary', description: 'Payroll', amount: 4000, account: 'Checking', notes: '' },
      { id: '2', date: '2026-11-02', type: 'expense', category: 'Housing', description: 'Cedar Grove Rent', amount: 1650, account: 'Checking', notes: '' },
      { id: '3', date: '2026-11-10', type: 'expense', category: 'Subscriptions', description: 'Netflix Plan', amount: 17.99, account: 'Card', notes: '' },
      { id: '4', date: '2026-11-12', type: 'expense', category: 'Shopping', description: 'One-Time Laptop', amount: 1200, account: 'Card', notes: '' },
      { id: '5', date: '2026-12-01', type: 'income', category: 'Salary', description: 'Payroll', amount: 4400, account: 'Checking', notes: '' },
      { id: '6', date: '2026-12-02', type: 'expense', category: 'Housing', description: 'Cedar Grove Rent', amount: 1650, account: 'Checking', notes: '' },
      { id: '7', date: '2026-12-10', type: 'expense', category: 'Subscriptions', description: 'Netflix Plan', amount: 17.99, account: 'Card', notes: '' },
    ];

    const mom = computeMonthOverMonthComparison(txs, '2026-12');
    expect(mom).not.toBeNull();
    expect(mom?.prevMonthShort).toBe('Nov');
    expect(mom?.incomeDeltaPct).toBe(10); // +10% income
    expect(mom?.expenseDeltaPct).toBeLessThan(0); // expenses dropped vs Nov

    const rec = detectRecurringExpenses(txs);
    expect(rec.items.map((i) => i.label)).toEqual(['Cedar Grove Rent', 'Netflix Plan']);
    expect(rec.estimatedMonthlyTotal).toBe(1667.99);
  });
});
