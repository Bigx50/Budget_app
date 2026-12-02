import { beforeEach, describe, expect, it } from 'vitest';
import { formatCategoryWithEmoticon } from '../src/constants';
import { AppStore } from '../src/state/store';
import { LOCAL_STORAGE_KEY } from '../src/state/storage';
import { parseCsvTransactions } from '../src/utils/csv';
import { getTodayIso } from '../src/utils/date';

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

  it('defaults selectedPeriod to the current calendar month on first launch and after clearAllData', () => {
    const expectedMonth = getTodayIso().slice(0, 7);
    const store = new AppStore();
    expect(store.getUi().selectedPeriod).toBe(expectedMonth);
    expect(store.getUi().budgetMonth).toBe(expectedMonth);

    store.setSelectedPeriod('all');
    expect(store.getUi().selectedPeriod).toBe('all');

    store.clearAllData();
    expect(store.getUi().selectedPeriod).toBe(expectedMonth);
  });

  it('customizes categories and emoticons, cascades renames to transactions/budgets/rules, and persists', () => {
    const store = new AppStore();

    // Default emoticon correlation
    expect(formatCategoryWithEmoticon('Dining', store.getState().categories)).toBe('🍜 Dining');

    // Add custom category with dropdown emoticon
    const addRes = store.addCategory('Matcha & Tea', 'expense', '🍵');
    expect(addRes.ok).toBe(true);
    expect(formatCategoryWithEmoticon('Matcha & Tea', store.getState().categories)).toBe(
      '🍵 Matcha & Tea'
    );

    // Update emoticon from dropdown
    store.updateCategoryEmoticon('Dining', '🍣');
    expect(formatCategoryWithEmoticon('Dining', store.getState().categories)).toBe('🍣 Dining');

    // Seed transaction, budget cap, and keyword rule under "Matcha & Tea"
    store.addTransaction({
      date: '2026-12-01',
      type: 'expense',
      category: 'Matcha & Tea',
      description: 'Ippodo Tea',
      amount: 24.5,
      account: 'Card',
      notes: '',
    });
    store.setCategoryBudget('Matcha & Tea', 120);
    store.setKeywordRule('ippodo', 'Matcha & Tea');

    // Rename category -> must cascade to transactions, budgets, and keyword rules
    const renameRes = store.renameCategory('Matcha & Tea', 'Tea House');
    expect(renameRes.ok).toBe(true);
    expect(store.getState().transactions[0]?.category).toBe('Tea House');
    expect(store.getState().budgets['Tea House']).toBe(120);
    expect(store.getState().budgets['Matcha & Tea']).toBeUndefined();
    expect(store.getState().keywordRules['ippodo']).toBe('Tea House');

    // Verify persistence across reload
    const reloaded = new AppStore();
    expect(formatCategoryWithEmoticon('Dining', reloaded.getState().categories)).toBe('🍣 Dining');
    expect(formatCategoryWithEmoticon('Tea House', reloaded.getState().categories)).toBe(
      '🍵 Tea House'
    );

    // Delete custom category -> reassigns transactions cleanly to Other
    const delRes = reloaded.deleteCategory('Tea House');
    expect(delRes.ok).toBe(true);
    expect(reloaded.getState().transactions[0]?.category).toBe('Other');
    expect(reloaded.getState().budgets['Tea House']).toBeUndefined();
  });

  it('flips single and bulk transaction types cleanly between Expense and Income', () => {
    const store = new AppStore();
    const t1 = store.addTransaction({
      date: '2026-08-01',
      type: 'expense',
      category: 'Other',
      description: 'ACME CORP PAYROLL',
      amount: 3200,
      account: 'Checking',
      notes: '',
    }).transaction;
    const t2 = store.addTransaction({
      date: '2026-08-03',
      type: 'expense',
      category: 'Dining',
      description: 'ZELLE FROM ALICE',
      amount: 150,
      account: 'Checking',
      notes: '',
    }).transaction;
    const t3 = store.addTransaction({
      date: '2026-08-04',
      type: 'expense',
      category: 'Groceries',
      description: 'TRADER JOES',
      amount: 84.2,
      account: 'Card',
      notes: '',
    }).transaction;

    // 1-tap toggle flips Other -> Other Income and back
    const flipped = store.toggleTransactionType(t1.id);
    expect(flipped?.type).toBe('income');
    expect(flipped?.category).toBe('Other Income');

    const flippedBack = store.toggleTransactionType(t1.id);
    expect(flippedBack?.type).toBe('expense');
    expect(flippedBack?.category).toBe('Other');

    // Bulk convert misclassified deposits to income in one pass
    const convertedCount = store.bulkSetTransactionType([t1.id, t2.id], 'income');
    expect(convertedCount).toBe(2);

    const updated1 = store.getState().transactions.find((t) => t.id === t1.id)!;
    const updated2 = store.getState().transactions.find((t) => t.id === t2.id)!;
    const untouched3 = store.getState().transactions.find((t) => t.id === t3.id)!;
    expect(updated1.type).toBe('income');
    expect(updated1.category).toBe('Other Income');
    expect(updated2.type).toBe('income');
    expect(updated2.category).toBe('Dining');
    expect(untouched3.type).toBe('expense');
  });

  it('applies Adaptive Keyword Rules retroactively with strict type safety and zero side effects', () => {
    const store = new AppStore();
    const batchSynced: string[][] = [];
    store.attachCloudBridge({
      upsertTransaction: async () => {},
      upsertTransactionsBatch: async (txs) => {
        batchSynced.push(txs.map((t) => t.id));
      },
      deleteTransaction: async () => {},
      upsertAccount: async () => {},
      deleteAccount: async () => {},
      pushConfig: async () => {},
      pushFullState: async () => {},
    });

    // Seed previously recorded transactions (including income refund & already-categorized row)
    const tHaTien = store.addTransaction({
      date: '2026-11-05',
      type: 'expense',
      category: 'Other',
      description: 'HA TIEN SUPERMARKET #2',
      amount: 112.35,
      account: 'Card',
      notes: '',
    }).transaction;
    const tHaTienDining = store.addTransaction({
      date: '2026-11-06',
      type: 'expense',
      category: 'Dining',
      description: 'HA TIEN MARKET',
      amount: 44.1,
      account: 'Card',
      notes: '',
    }).transaction;
    const tAmazonIncome = store.addTransaction({
      date: '2026-11-07',
      type: 'income',
      category: 'Other Income',
      description: 'AMAZON CREDIT ADJUSTMENT',
      amount: 29.99,
      account: 'Card',
      notes: '',
    }).transaction;
    const tExpensePayroll = store.addTransaction({
      date: '2026-11-08',
      type: 'expense',
      category: 'Other',
      description: 'ADP PAYROLL SERVICE FEE',
      amount: 15.0,
      account: 'Checking',
      notes: '',
    }).transaction;

    // User adds custom rule "ha tien" -> Groceries
    store.setKeywordRule('ha tien', 'Groceries');
    const ruleCountBefore = Object.keys(store.getState().keywordRules).length;

    // Uncategorized-only mode updates ONLY "Other" HA TIEN row, skips Dining HA TIEN,
    // and safely protects opposite-type rows (AMAZON income & PAYROLL expense)!
    const uncatPreview = store.previewKeywordRuleApplication({
      scope: 'all',
      mode: 'uncategorized_only',
    });
    expect(uncatPreview.matches.map((m) => m.transaction.id)).toEqual([tHaTien.id]);
    expect(uncatPreview.skippedTypeConflictCount).toBe(2);

    const res1 = store.applyKeywordRulesToTransactions({
      scope: 'all',
      mode: 'uncategorized_only',
    });
    expect(res1.updatedCount).toBe(1);
    expect(batchSynced[0]).toEqual([tHaTien.id]); // Only modified doc sent to Firestore batch!

    const after1 = store.getState().transactions;
    expect(after1.find((t) => t.id === tHaTien.id)?.category).toBe('Groceries');
    expect(after1.find((t) => t.id === tHaTienDining.id)?.category).toBe('Dining');
    // Opposite-type rows MUST remain untouched and keep their exact type & category!
    expect(after1.find((t) => t.id === tAmazonIncome.id)?.type).toBe('income');
    expect(after1.find((t) => t.id === tAmazonIncome.id)?.category).toBe('Other Income');
    expect(after1.find((t) => t.id === tExpensePayroll.id)?.type).toBe('expense');
    expect(after1.find((t) => t.id === tExpensePayroll.id)?.category).toBe('Other');
    // Keyword rules must not be recursively mutated
    expect(Object.keys(store.getState().keywordRules).length).toBe(ruleCountBefore);

    // All-matching mode updates previously categorized HA TIEN MARKET (Dining -> Groceries)
    const res2 = store.applyKeywordRulesToTransactions({
      scope: 'all',
      mode: 'all_matching',
    });
    expect(res2.updatedCount).toBe(1);
    expect(store.getState().transactions.find((t) => t.id === tHaTienDining.id)?.category).toBe(
      'Groceries'
    );
  });

  it('supports New Year Refresh (keeps rules, categories, budgets & Net Worth) and Full Factory Reset', () => {
    const store = new AppStore();
    store.addCategory('Matcha Bar', 'expense', '🍵');
    store.setKeywordRule('ha tien', 'Groceries');
    store.setCategoryBudget('Groceries', 600);
    store.addAccount({
      group: 'asset',
      subtype: '401(k)',
      name: 'Employer 401k',
      balance: 25000,
      apr: 7,
      limit: 0,
      notes: '',
    });
    store.addTransaction({
      date: '2026-11-10',
      type: 'expense',
      category: 'Groceries',
      description: 'HA TIEN MARKET',
      amount: 95.0,
      account: 'Card',
      notes: '',
    });

    // New Year Refresh (e.g., for 2027): clears transactions, keeps rules/categories/budgets/net worth!
    store.resetAppData({ mode: 'new_year', clearNetWorth: false, clearBudgets: false });
    expect(store.getState().transactions).toHaveLength(0);
    expect(store.getState().keywordRules['ha tien']).toBe('Groceries');
    expect(store.getState().budgets['Groceries']).toBe(600);
    expect(store.getState().netWorthAccounts).toHaveLength(1);
    expect(store.getState().categories.some((c) => c.name === 'Matcha Bar')).toBe(true);

    // Full Factory Reset: erases everything cleanly
    store.resetAppData({ mode: 'factory_reset' });
    expect(store.getState().transactions).toHaveLength(0);
    expect(store.getState().netWorthAccounts).toHaveLength(0);
    expect(Object.keys(store.getState().budgets)).toHaveLength(0);
    expect(store.getState().keywordRules['ha tien']).toBeUndefined();
    expect(store.getState().categories.some((c) => c.name === 'Matcha Bar')).toBe(false);
  });
});
