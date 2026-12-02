import { CHECKING_SUBTYPES, RETIREMENT_SUBTYPES, SAVINGS_SUBTYPES } from '../constants';
import type { NetWorthAccount, Transaction } from '../types';
import { fromCents, roundMoney, sumMoney, toCents } from './currency';
import {
  formatMonthLabel,
  getMonthKey,
  getTodayIso,
  getWeekdayIndex,
  WEEKDAY_FULL_NAMES,
  WEEKDAY_LABELS,
} from './date';
import { extractMerchantKeyword } from './keywords';

export interface PeriodSummary {
  totalIncome: number;
  totalExpenses: number;
  netCashFlow: number;
  incomeCount: number;
  expenseCount: number;
  expenseOfIncomePct: number;
  savingsRatePct: number;
}

export interface NetWorthSummary {
  totalAssets: number;
  totalLiabilities: number;
  netWorth: number;
  retirementTotal: number;
  checkingTotal: number;
  savingsTotal: number;
  cashTotal: number;
  assetCount: number;
  liabilityCount: number;
  debtToAssetRatioPct: number | null;
  assetAllocation: { subtype: string; amount: number; sharePct: number }[];
}

export interface BudgetRowStats {
  category: string;
  limit: number;
  spent: number;
  remaining: number;
  usedPct: number;
  status: 'on_track' | 'near_limit' | 'over_budget' | 'unbudgeted';
}

export interface BudgetOverviewStats {
  totalLimit: number;
  totalSpent: number;
  totalRemaining: number;
  usedPct: number;
  onTrackCount: number;
  nearLimitCount: number;
  overBudgetCount: number;
  rows: BudgetRowStats[];
}

export interface SmartInsights {
  topCategory: { category: string; amount: number; sharePct: number } | null;
  peakWeekday: { dayName: string; amount: number; count: number } | null;
  budgetHealth: {
    label: string;
    detail: string;
    tone: 'healthy' | 'warning' | 'danger' | 'neutral';
    kaomoji: string;
  };
}

export interface MonthlyCashFlowPoint {
  monthKey: string;
  income: number;
  expenses: number;
  net: number;
  incomeCount: number;
  expenseCount: number;
}

export interface CategoryBreakdownItem {
  category: string;
  amount: number;
  sharePct: number;
  count: number;
}

export interface WeekdayPatternPoint {
  label: string;
  fullName: string;
  amount: number;
  count: number;
  isWeekend: boolean;
}

export interface DailyPatternPoint {
  date: string;
  amount: number;
}

export function getAvailableMonths(transactions: readonly Transaction[]): string[] {
  const set = new Set<string>();
  for (const tx of transactions) {
    if (tx.date && tx.date.length >= 7) {
      set.add(getMonthKey(tx.date));
    }
  }
  return Array.from(set).sort((a, b) => b.localeCompare(a));
}

export function filterTransactionsByPeriod(
  transactions: readonly Transaction[],
  period: string
): Transaction[] {
  if (!period || period === 'all') return [...transactions];
  return transactions.filter((tx) => getMonthKey(tx.date) === period);
}

/**
 * Zero-guarded income, expense, net cash flow, and savings rate metrics.
 */
export function computePeriodSummary(transactions: readonly Transaction[]): PeriodSummary {
  let incomeCents = 0;
  let expenseCents = 0;
  let incomeCount = 0;
  let expenseCount = 0;

  for (const tx of transactions) {
    const cents = toCents(Math.abs(tx.amount));
    if (tx.type === 'income') {
      incomeCents += cents;
      incomeCount += 1;
    } else {
      expenseCents += cents;
      expenseCount += 1;
    }
  }

  const totalIncome = fromCents(incomeCents);
  const totalExpenses = fromCents(expenseCents);
  const netCashFlow = fromCents(incomeCents - expenseCents);

  const rawExpensePct =
    incomeCents > 0 ? Number(((expenseCents / incomeCents) * 100).toFixed(1)) : 0;
  const rawSavingsPct =
    incomeCents > 0 ? Number((((incomeCents - expenseCents) / incomeCents) * 100).toFixed(1)) : 0;

  const expenseOfIncomePct = Object.is(rawExpensePct, -0) ? 0 : rawExpensePct;
  const savingsRatePct = Object.is(rawSavingsPct, -0) ? 0 : rawSavingsPct;

  return {
    totalIncome,
    totalExpenses,
    netCashFlow,
    incomeCount,
    expenseCount,
    expenseOfIncomePct,
    savingsRatePct,
  };
}

/**
 * Computes Credit Utilization % for liabilities that specify a positive credit limit.
 */
export function computeCreditUtilization(account: NetWorthAccount): number | null {
  if (account.group !== 'liability' || account.limit <= 0) return null;
  return Number(((Math.max(0, account.balance) / account.limit) * 100).toFixed(1));
}

/**
 * Zero-guarded Net Worth, Retirement Total, Debt-to-Asset Ratio, and Asset Allocation.
 */
export function computeNetWorthSummary(accounts: readonly NetWorthAccount[]): NetWorthSummary {
  let assetCents = 0;
  let liabilityCents = 0;
  let retirementCents = 0;
  let checkingCents = 0;
  let savingsCents = 0;
  let assetCount = 0;
  let liabilityCount = 0;
  const subtypeMap = new Map<string, number>();

  for (const acc of accounts) {
    const cents = toCents(Math.max(0, acc.balance));
    if (acc.group === 'asset') {
      assetCents += cents;
      assetCount += 1;
      if (RETIREMENT_SUBTYPES.has(acc.subtype)) {
        retirementCents += cents;
      }
      if (CHECKING_SUBTYPES.has(acc.subtype)) {
        checkingCents += cents;
      }
      if (SAVINGS_SUBTYPES.has(acc.subtype)) {
        savingsCents += cents;
      }
      subtypeMap.set(acc.subtype, (subtypeMap.get(acc.subtype) ?? 0) + cents);
    } else {
      liabilityCents += cents;
      liabilityCount += 1;
    }
  }

  const totalAssets = fromCents(assetCents);
  const totalLiabilities = fromCents(liabilityCents);
  const netWorth = fromCents(assetCents - liabilityCents);
  const retirementTotal = fromCents(retirementCents);
  const checkingTotal = fromCents(checkingCents);
  const savingsTotal = fromCents(savingsCents);
  const cashTotal = fromCents(checkingCents + savingsCents);

  // Zero-denominator guard: Debt-to-Asset ratio is undefined (null -> "—") when totalAssets is $0.00
  const debtToAssetRatioPct =
    assetCents > 0 ? Number(((liabilityCents / assetCents) * 100).toFixed(1)) : null;

  const assetAllocation = Array.from(subtypeMap.entries())
    .filter(([, cents]) => cents > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([subtype, cents]) => ({
      subtype,
      amount: fromCents(cents),
      sharePct: assetCents > 0 ? Number(((cents / assetCents) * 100).toFixed(1)) : 0,
    }));

  return {
    totalAssets,
    totalLiabilities,
    netWorth,
    retirementTotal,
    checkingTotal,
    savingsTotal,
    cashTotal,
    assetCount,
    liabilityCount,
    debtToAssetRatioPct,
    assetAllocation,
  };
}

/**
 * Evaluates monthly category budget progress for a specific month's transactions.
 */
export function computeBudgetStats(
  monthTransactions: readonly Transaction[],
  budgets: Record<string, number>,
  baseCategories: readonly string[]
): BudgetOverviewStats {
  const spentByCategory = new Map<string, number>();
  for (const tx of monthTransactions) {
    if (tx.type !== 'expense') continue;
    spentByCategory.set(
      tx.category,
      (spentByCategory.get(tx.category) ?? 0) + toCents(Math.abs(tx.amount))
    );
  }

  const allCategories = new Set<string>(baseCategories);
  for (const cat of Object.keys(budgets)) allCategories.add(cat);
  for (const cat of spentByCategory.keys()) allCategories.add(cat);

  const rows: BudgetRowStats[] = [];
  let totalLimitCents = 0;
  let totalSpentCents = 0;
  let onTrackCount = 0;
  let nearLimitCount = 0;
  let overBudgetCount = 0;

  for (const category of allCategories) {
    const limit = roundMoney(Math.max(0, budgets[category] ?? 0));
    const limitCents = toCents(limit);
    const spentCents = spentByCategory.get(category) ?? 0;
    const spent = fromCents(spentCents);
    const remaining = fromCents(limitCents - spentCents);

    let usedPct = 0;
    let status: BudgetRowStats['status'] = 'unbudgeted';

    if (limitCents > 0) {
      totalLimitCents += limitCents;
      totalSpentCents += spentCents;
      usedPct = Number(((spentCents / limitCents) * 100).toFixed(1));
      if (spentCents > limitCents) {
        status = 'over_budget';
        overBudgetCount += 1;
      } else if (spentCents * 100 >= limitCents * 80) {
        status = 'near_limit';
        nearLimitCount += 1;
      } else {
        status = 'on_track';
        onTrackCount += 1;
      }
    }

    rows.push({
      category,
      limit,
      spent,
      remaining,
      usedPct,
      status,
    });
  }

  // Sort: budgeted categories first (highest % used first), then unbudgeted with spending, then alphabetically
  rows.sort((a, b) => {
    const aHasLimit = a.limit > 0 ? 1 : 0;
    const bHasLimit = b.limit > 0 ? 1 : 0;
    if (aHasLimit !== bHasLimit) return bHasLimit - aHasLimit;
    if (aHasLimit && bHasLimit && b.usedPct !== a.usedPct) return b.usedPct - a.usedPct;
    if (b.spent !== a.spent) return b.spent - a.spent;
    return a.category.localeCompare(b.category);
  });

  const totalLimit = fromCents(totalLimitCents);
  const totalSpent = fromCents(totalSpentCents);
  const totalRemaining = fromCents(totalLimitCents - totalSpentCents);
  const usedPct =
    totalLimitCents > 0 ? Number(((totalSpentCents / totalLimitCents) * 100).toFixed(1)) : 0;

  return {
    totalLimit,
    totalSpent,
    totalRemaining,
    usedPct,
    onTrackCount,
    nearLimitCount,
    overBudgetCount,
    rows,
  };
}

/**
 * Computes expense category totals & percentage shares for the Doughnut chart.
 */
export function computeCategoryBreakdown(
  transactions: readonly Transaction[]
): CategoryBreakdownItem[] {
  const map = new Map<string, { cents: number; count: number }>();
  let totalCents = 0;

  for (const tx of transactions) {
    if (tx.type !== 'expense') continue;
    const cents = toCents(Math.abs(tx.amount));
    totalCents += cents;
    const existing = map.get(tx.category) ?? { cents: 0, count: 0 };
    existing.cents += cents;
    existing.count += 1;
    map.set(tx.category, existing);
  }

  return Array.from(map.entries())
    .sort((a, b) => b[1].cents - a[1].cents)
    .map(([category, data]) => ({
      category,
      amount: fromCents(data.cents),
      sharePct: totalCents > 0 ? Number(((data.cents / totalCents) * 100).toFixed(1)) : 0,
      count: data.count,
    }));
}

/**
 * Computes all-time monthly Income, Expenses, and Net Savings series (sorted oldest -> newest).
 */
export function computeMonthlyCashFlowSeries(
  allTransactions: readonly Transaction[]
): MonthlyCashFlowPoint[] {
  const map = new Map<
    string,
    { income: number; expenses: number; incomeCount: number; expenseCount: number }
  >();

  for (const tx of allTransactions) {
    const mk = getMonthKey(tx.date);
    const entry = map.get(mk) ?? { income: 0, expenses: 0, incomeCount: 0, expenseCount: 0 };
    const cents = toCents(Math.abs(tx.amount));
    if (tx.type === 'income') {
      entry.income += cents;
      entry.incomeCount += 1;
    } else {
      entry.expenses += cents;
      entry.expenseCount += 1;
    }
    map.set(mk, entry);
  }

  return Array.from(map.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([monthKey, vals]) => ({
      monthKey,
      income: fromCents(vals.income),
      expenses: fromCents(vals.expenses),
      net: fromCents(vals.income - vals.expenses),
      incomeCount: vals.incomeCount,
      expenseCount: vals.expenseCount,
    }));
}

/**
 * Computes Weekday vs. Weekend totals and chronological Daily Trend for expenses.
 */
export function computeSpendingPatterns(transactions: readonly Transaction[]): {
  byWeekday: WeekdayPatternPoint[];
  dailyTrend: DailyPatternPoint[];
} {
  const weekdayTotals = Array.from({ length: 7 }, () => ({ cents: 0, count: 0 }));
  const dailyMap = new Map<string, number>();

  for (const tx of transactions) {
    if (tx.type !== 'expense') continue;
    const cents = toCents(Math.abs(tx.amount));
    const idx = getWeekdayIndex(tx.date);
    const bucket = weekdayTotals[idx]!;
    bucket.cents += cents;
    bucket.count += 1;
    dailyMap.set(tx.date, (dailyMap.get(tx.date) ?? 0) + cents);
  }

  const byWeekday: WeekdayPatternPoint[] = weekdayTotals.map((bucket, idx) => ({
    label: WEEKDAY_LABELS[idx]!,
    fullName: WEEKDAY_FULL_NAMES[idx]!,
    amount: fromCents(bucket.cents),
    count: bucket.count,
    isWeekend: idx >= 5,
  }));

  const dailyTrend: DailyPatternPoint[] = Array.from(dailyMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, cents]) => ({
      date,
      amount: fromCents(cents),
    }));

  return { byWeekday, dailyTrend };
}

/**
 * Computes the Smart Insights strip (Top Expense Category, Peak Spending Weekday, Budget Health).
 */
export function computeSmartInsights(
  periodTransactions: readonly Transaction[],
  budgetMonthTransactions: readonly Transaction[],
  budgets: Record<string, number>
): SmartInsights {
  const breakdown = computeCategoryBreakdown(periodTransactions);
  const topCat = breakdown[0] ?? null;

  const { byWeekday } = computeSpendingPatterns(periodTransactions);
  const peak = [...byWeekday].sort((a, b) => b.amount - a.amount)[0];
  const peakWeekday =
    peak && peak.amount > 0
      ? { dayName: peak.fullName, amount: peak.amount, count: peak.count }
      : null;

  const budgetStats = computeBudgetStats(budgetMonthTransactions, budgets, []);
  const activeBudgetCount =
    budgetStats.onTrackCount + budgetStats.nearLimitCount + budgetStats.overBudgetCount;

  let budgetHealth: SmartInsights['budgetHealth'];
  if (activeBudgetCount === 0) {
    budgetHealth = {
      label: 'No Caps Set',
      detail: 'Set monthly category caps in Budgets',
      tone: 'neutral',
      kaomoji: '(・_・;)',
    };
  } else if (budgetStats.overBudgetCount > 0) {
    budgetHealth = {
      label: `${budgetStats.overBudgetCount} Over Budget`,
      detail: `${budgetStats.onTrackCount} on track • ${budgetStats.nearLimitCount} near limit`,
      tone: 'danger',
      kaomoji: '(╥﹏╥)',
    };
  } else if (budgetStats.nearLimitCount > 0) {
    budgetHealth = {
      label: `${budgetStats.nearLimitCount} Near Limit`,
      detail: `${budgetStats.onTrackCount} of ${activeBudgetCount} safely on track`,
      tone: 'warning',
      kaomoji: '(・_・;)',
    };
  } else {
    budgetHealth = {
      label: 'All Caps On Track',
      detail: `${activeBudgetCount} active caps • ${budgetStats.usedPct.toFixed(1)}% utilized`,
      tone: 'healthy',
      kaomoji: '(◕‿◕✿)',
    };
  }

  return {
    topCategory: topCat
      ? { category: topCat.category, amount: topCat.amount, sharePct: topCat.sharePct }
      : null,
    peakWeekday,
    budgetHealth,
  };
}

export function getSavingsKaomoji(summary: PeriodSummary): string {
  if (summary.incomeCount === 0 && summary.expenseCount === 0) return '(・_・;)';
  if (summary.netCashFlow < 0) return '(╥﹏╥)';
  if (summary.savingsRatePct >= 20) return '(◕‿◕✿)';
  if (summary.netCashFlow > 0) return '(*^▽^*)';
  return '(・_・;)';
}

/**
 * Formats Savings Rate cleanly for KPI display, avoiding jarring extreme ratios like -34425.6%
 * when income is tiny relative to expenses (e.g., a month with only a small refund or credit-card spend).
 */
export function formatSavingsRateDisplay(summary: PeriodSummary): {
  text: string;
  exactTitle: string;
} {
  if (summary.totalIncome <= 0) {
    return summary.totalExpenses > 0
      ? { text: '—', exactTitle: 'No deposits logged in this period' }
      : { text: '0.0%', exactTitle: '0.0% (No transactions logged yet)' };
  }
  const exact = `${summary.savingsRatePct.toFixed(1)}%`;
  if (summary.savingsRatePct < -100) {
    return {
      text: '<-100%',
      exactTitle: `Exact savings rate: ${exact}`,
    };
  }
  return { text: exact, exactTitle: exact };
}

/**
 * Formats Expense-to-Income ratio cleanly for KPI subtitles (e.g., "37.1% of income" or "345× income").
 */
export function formatExpenseOfIncomeDisplay(summary: PeriodSummary): string {
  if (summary.totalIncome <= 0) {
    return summary.expenseCount > 0 ? 'no income logged' : '0.0% of income';
  }
  if (summary.expenseOfIncomePct > 999) {
    const multiple = Math.round(summary.totalExpenses / summary.totalIncome);
    return `${multiple}× income`;
  }
  return `${summary.expenseOfIncomePct.toFixed(1)}% of income`;
}

export interface MonthOverMonthComparison {
  prevMonthKey: string;
  prevMonthShort: string;
  incomeDeltaPct: number | null;
  expenseDeltaPct: number | null;
  netDeltaAmount: number;
}

export interface MonthPaceInfo {
  isCurrentMonth: boolean;
  dayOfMonth: number;
  daysInMonth: number;
  daysRemaining: number;
  pacePct: number;
}

export interface RecurringExpenseItem {
  merchantKey: string;
  label: string;
  category: string;
  averageAmount: number;
  monthCount: number;
  lastDate: string;
}

/**
 * Returns the previous calendar month key (e.g., "2026-01" -> "2025-12").
 */
export function getPreviousMonthKey(monthKey: string): string | null {
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey.trim());
  if (!m) return null;
  let year = Number(m[1]);
  let month = Number(m[2]) - 1;
  if (month < 1) {
    month = 12;
    year -= 1;
  }
  return `${year}-${String(month).padStart(2, '0')}`;
}

/**
 * Compares the selected month's income, expenses, and net cash flow against the immediately
 * preceding calendar month (Monarch-style MoM delta badges).
 */
export function computeMonthOverMonthComparison(
  allTransactions: readonly Transaction[],
  selectedPeriod: string
): MonthOverMonthComparison | null {
  if (selectedPeriod === 'all') return null;
  const prevMonthKey = getPreviousMonthKey(selectedPeriod);
  if (!prevMonthKey) return null;

  const prevTx = filterTransactionsByPeriod(allTransactions, prevMonthKey);
  if (prevTx.length === 0) return null;

  const currSummary = computePeriodSummary(filterTransactionsByPeriod(allTransactions, selectedPeriod));
  const prevSummary = computePeriodSummary(prevTx);

  const pctDelta = (curr: number, prev: number): number | null => {
    if (prev <= 0) return null;
    const raw = ((curr - prev) / prev) * 100;
    const rounded = Number(raw.toFixed(1));
    return Object.is(rounded, -0) ? 0 : rounded;
  };

  return {
    prevMonthKey,
    prevMonthShort: formatMonthLabel(prevMonthKey, true).split(' ')[0] ?? prevMonthKey,
    incomeDeltaPct: pctDelta(currSummary.totalIncome, prevSummary.totalIncome),
    expenseDeltaPct: pctDelta(currSummary.totalExpenses, prevSummary.totalExpenses),
    netDeltaAmount: fromCents(toCents(currSummary.netCashFlow) - toCents(prevSummary.netCashFlow)),
  };
}

/**
 * Computes day-of-month pacing metrics (Copilot-style "Today" pacing tick & Simplifi-style
 * remaining daily safe spend) for a given YYYY-MM month key.
 */
export function computeMonthPaceInfo(monthKey: string, todayIso = getTodayIso()): MonthPaceInfo {
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey.trim());
  if (!m) {
    return { isCurrentMonth: false, dayOfMonth: 1, daysInMonth: 30, daysRemaining: 30, pacePct: 0 };
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const currentMonthKey = todayIso.slice(0, 7);
  const isCurrentMonth = monthKey === currentMonthKey;
  const dayOfMonth = isCurrentMonth
    ? Math.min(daysInMonth, Math.max(1, Number(todayIso.slice(8, 10)) || 1))
    : daysInMonth;
  const daysRemaining = isCurrentMonth ? Math.max(1, daysInMonth - dayOfMonth + 1) : 0;
  const pacePct = Number(((dayOfMonth / daysInMonth) * 100).toFixed(1));

  return {
    isCurrentMonth,
    dayOfMonth,
    daysInMonth,
    daysRemaining,
    pacePct,
  };
}

/**
 * Automatically detects recurring monthly bills and subscriptions across the ledger
 * (merchants appearing in >= 2 distinct months with consistent billing amounts within ±20%).
 */
export function detectRecurringExpenses(
  allTransactions: readonly Transaction[]
): { items: RecurringExpenseItem[]; estimatedMonthlyTotal: number } {
  const groups = new Map<
    string,
    { label: string; category: string; months: Set<string>; amounts: number[]; lastDate: string }
  >();

  for (const tx of allTransactions) {
    if (tx.type !== 'expense') continue;
    const key =
      extractMerchantKeyword(tx.description) ??
      tx.description.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!key || key.length < 2) continue;

    const mk = getMonthKey(tx.date);
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, {
        label: tx.description.trim(),
        category: tx.category,
        months: new Set([mk]),
        amounts: [Math.abs(tx.amount)],
        lastDate: tx.date,
      });
    } else {
      existing.months.add(mk);
      existing.amounts.push(Math.abs(tx.amount));
      if (tx.date > existing.lastDate) {
        existing.lastDate = tx.date;
        existing.label = tx.description.trim();
        existing.category = tx.category;
      }
    }
  }

  const items: RecurringExpenseItem[] = [];
  for (const [merchantKey, g] of groups.entries()) {
    if (g.months.size < 2) continue;
    // Skip very frequent variable merchants (e.g., 12 coffee runs across 2 months)
    if (g.amounts.length > g.months.size * 2) continue;

    const sorted = [...g.amounts].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)]!;
    if (median <= 0) continue;

    const consistent = sorted.every((amt) => Math.abs(amt - median) <= Math.max(2, median * 0.2));
    if (!consistent) continue;

    const avgCents = Math.round(
      g.amounts.reduce((acc, a) => acc + toCents(a), 0) / g.amounts.length
    );

    items.push({
      merchantKey,
      label: g.label,
      category: g.category,
      averageAmount: fromCents(avgCents),
      monthCount: g.months.size,
      lastDate: g.lastDate,
    });
  }

  items.sort((a, b) => b.averageAmount - a.averageAmount);
  const estimatedMonthlyTotal = sumMoney(items.map((i) => i.averageAmount));
  return { items, estimatedMonthlyTotal };
}

export function computeFilteredTotals(transactions: readonly Transaction[]): {
  income: number;
  expenses: number;
  net: number;
} {
  const income = sumMoney(
    transactions.filter((t) => t.type === 'income').map((t) => Math.abs(t.amount))
  );
  const expenses = sumMoney(
    transactions.filter((t) => t.type === 'expense').map((t) => Math.abs(t.amount))
  );
  return {
    income,
    expenses,
    net: roundMoney(income - expenses),
  };
}
