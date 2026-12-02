import { beforeEach, describe, expect, it } from 'vitest';
import { AppStore } from '../src/state/store';
import { LOCAL_STORAGE_KEY } from '../src/state/storage';
import { parseCsvTransactions } from '../src/utils/csv';

describe('AppStore state engine, adaptive learning, CSV dedupe & layout persistence', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('starts completely empty on first launch with optional Load Sample Data', () => {
    const store = new AppStore();
    expect(store.getState().transactions).toHaveLength(0);
    expect(store.getState().netWorthAccounts).toHaveLength(0);
    expect(Object.keys(store.getState().budgets)).toHaveLength(0);

    store.loadSampleData();
    expect(store.getState().transactions.length).toBeGreaterThan(15);
    expect(store.getState().netWorthAccounts.length).toBeGreaterThan(5);

    store.clearAllData();
    expect(store.getState().transactions).toHaveLength(0);
    expect(store.getState().netWorthAccounts).toHaveLength(0);
  });

  it('teaches the keyword engine when editing a transaction category and applies it to future CSV imports', () => {
    const store = new AppStore();
    const { transaction } = store.addTransaction({
      date: '2026-12-03',
      type: 'expense',
      category: 'Other',
      description: 'SQ *KOTO MATCHA HOUSE #12',
      amount: 16.5,
      account: 'Credit Card',
      notes: '',
    });

    // Editing category from Other -> Dining teaches "koto matcha house"
    const { learnedKeyword } = store.updateTransaction(transaction.id, {
      ...transaction,
      category: 'Dining',
    });

    expect(learnedKeyword).toBe('koto matcha house');
    expect(store.getState().keywordRules['koto matcha house']).toBe('Dining');

    // Future CSV import without category auto-assigns Dining!
    const csv = 'Date,Description,Category,Type,Amount\n2026-12-10,Koto Matcha House #88,,expense,18.25';
    const parsed = parseCsvTransactions(csv, store.getState().keywordRules);
    expect(parsed.rows[0]?.transaction.category).toBe('Dining');
    expect(parsed.rows[0]?.autoCategorized).toBe(true);
  });

  it('skips duplicate transactions in Merge mode and resets cleanly in Replace mode', () => {
    const store = new AppStore();
    const rows = [
      {
        date: '2026-12-01',
        type: 'expense' as const,
        category: 'Groceries',
        description: "Trader Joe's",
        amount: 88.5,
        account: 'Card',
        notes: '',
      },
    ];

    const first = store.importCsvTransactions(rows, 'merge');
    expect(first.importedCount).toBe(1);
    expect(first.skippedDuplicates).toBe(0);

    const second = store.importCsvTransactions(rows, 'merge');
    expect(second.importedCount).toBe(0);
    expect(second.skippedDuplicates).toBe(1);
    expect(store.getState().transactions).toHaveLength(1);

    // Two identical $5.75 coffees on the same day inside one CSV must BOTH be imported,
    // while re-importing the same CSV skips both!
    const twoCoffees = [
      {
        date: '2026-12-04',
        type: 'expense' as const,
        category: 'Dining',
        description: 'Starbucks',
        amount: 5.75,
        account: 'Card',
        notes: '',
      },
      {
        date: '2026-12-04',
        type: 'expense' as const,
        category: 'Dining',
        description: 'Starbucks',
        amount: 5.75,
        account: 'Card',
        notes: '',
      },
    ];
    const coffeeFirst = store.importCsvTransactions(twoCoffees, 'merge');
    expect(coffeeFirst.importedCount).toBe(2);
    expect(coffeeFirst.skippedDuplicates).toBe(0);

    const coffeeReimport = store.importCsvTransactions(twoCoffees, 'merge');
    expect(coffeeReimport.importedCount).toBe(0);
    expect(coffeeReimport.skippedDuplicates).toBe(2);
  });

  it('swaps and toggles Overview dashboard sections and persists across store reloads', () => {
    const store = new AppStore();
    const initialOrder = store.getState().dashboardLayout.map((s) => s.id);
    expect(initialOrder).toEqual(['networth_snapshot', 'insights', 'charts', 'patterns']);

    store.swapDashboardSections('networth_snapshot', 'charts');
    store.toggleDashboardSection('insights', false);

    expect(window.localStorage.getItem(LOCAL_STORAGE_KEY)).toBeTruthy();

    // Simulate full page reload by creating a brand new AppStore from localStorage
    const reloaded = new AppStore();
    expect(reloaded.getState().dashboardLayout.map((s) => s.id)).toEqual([
      'charts',
      'insights',
      'networth_snapshot',
      'patterns',
    ]);
    expect(
      reloaded.getState().dashboardLayout.find((s) => s.id === 'insights')?.visible
    ).toBe(false);
  });

  it('updates Net Worth accounts immediately with 2-decimal precision', () => {
    const store = new AppStore();
    const acc = store.addAccount({
      group: 'asset',
      subtype: '401(k)',
      name: 'Employer 401(k)',
      balance: 48500.556,
      apr: 7.2,
      limit: 0,
      notes: 'Match',
    });
    expect(acc.balance).toBe(48500.56);

    store.updateAccount(acc.id, { ...acc, balance: 50000.1 });
    expect(store.getState().netWorthAccounts[0]?.balance).toBe(50000.1);

    store.deleteAccount(acc.id);
    expect(store.getState().netWorthAccounts).toHaveLength(0);
  });
});
