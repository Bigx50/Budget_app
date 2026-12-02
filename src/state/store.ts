import {
  createEmptyState,
  createSampleState,
  DEFAULT_CATEGORIES,
  DEFAULT_DASHBOARD_LAYOUT,
  DEFAULT_KEYWORD_RULES,
  getCategoryEmoticon,
} from '../constants';
import type {
  AppState,
  AppTab,
  CategoryDefinition,
  DashboardSectionId,
  NetWorthAccount,
  PatternMode,
  SyncStatusInfo,
  Transaction,
  TransactionType,
} from '../types';
import { filterTransactionsByPeriod, getAvailableMonths } from '../utils/calculations';
import { computeTransactionFingerprint } from '../utils/csv';
import { roundMoney } from '../utils/currency';
import { getTodayIso, normalizeDate } from '../utils/date';
import { createId } from '../utils/dom';
import {
  extractMerchantKeyword,
  matchKeywordRuleDetail,
  shouldAutoCategorize,
} from '../utils/keywords';
import { mergeAppStates, type MergeSummary } from '../sync/localSync';
import {
  loadStateFromIndexedDb,
  loadStateFromLocalStorage,
  saveStateToIndexedDb,
  saveStateToLocalStorage,
} from './storage';

export interface CloudSyncBridge {
  upsertTransaction: (tx: Transaction) => Promise<void>;
  upsertTransactionsBatch?: (txs: readonly Transaction[]) => Promise<void>;
  deleteTransaction: (id: string) => Promise<void>;
  upsertAccount: (account: NetWorthAccount) => Promise<void>;
  deleteAccount: (id: string) => Promise<void>;
  pushConfig: (state: AppState) => Promise<void>;
  pushFullState: (state: AppState) => Promise<void>;
}

export interface KeywordRuleMatchPreview {
  transaction: Transaction;
  oldCategory: string;
  newCategory: string;
  matchedKeyword: string;
}

export interface KeywordRuleApplyOptions {
  scope: 'all' | string;
  mode: 'uncategorized_only' | 'all_matching';
}

export interface KeywordRuleApplyResult {
  updatedCount: number;
  unchangedCount: number;
  skippedTypeConflictCount: number;
}

export interface ResetAppOptions {
  mode: 'new_year' | 'factory_reset';
  clearNetWorth?: boolean;
  clearBudgets?: boolean;
}

export interface StoreUiState {
  activeTab: AppTab;
  selectedPeriod: string; // 'all' | 'YYYY-MM'
  budgetMonth: string; // 'YYYY-MM'
  patternMode: PatternMode;
  isCustomizingLayout: boolean;
  syncStatus: SyncStatusInfo;
}

export interface CsvImportReport {
  importedCount: number;
  skippedDuplicates: number;
  mode: 'merge' | 'replace';
}

type Listener = () => void;
type SyncStatusListener = (status: SyncStatusInfo) => void;

export class AppStore {
  private state: AppState;
  private ui: StoreUiState;
  private listeners = new Set<Listener>();
  private syncStatusListeners = new Set<SyncStatusListener>();
  private cloudBridge: CloudSyncBridge | null = null;
  private userSelectedBudgetMonth = false;

  constructor(initialState?: AppState) {
    this.state = initialState ?? loadStateFromLocalStorage();
    const currentMonth = getTodayIso().slice(0, 7);
    this.ui = {
      activeTab: 'overview',
      selectedPeriod: currentMonth,
      budgetMonth: currentMonth,
      patternMode: 'weekday',
      isCustomizingLayout: false,
      syncStatus: {
        status: 'unconfigured',
        userEmail: null,
        userDisplayName: null,
        userPhotoUrl: null,
        lastSyncedAt: null,
        message: 'Local-first mode active.',
        configSource: 'none',
      },
    };
  }

  public attachCloudBridge(bridge: CloudSyncBridge): void {
    this.cloudBridge = bridge;
  }

  /**
   * Restores backup from IndexedDB if localStorage was cleared by the browser.
   */
  public async hydrateFromIndexedDbFallback(): Promise<void> {
    if (
      this.state.transactions.length > 0 ||
      this.state.netWorthAccounts.length > 0 ||
      Object.keys(this.state.budgets).length > 0
    ) {
      return;
    }
    const idbState = await loadStateFromIndexedDb();
    if (
      idbState &&
      (idbState.transactions.length > 0 ||
        idbState.netWorthAccounts.length > 0 ||
        Object.keys(idbState.budgets).length > 0)
    ) {
      this.state = idbState;
      saveStateToLocalStorage(this.state);
      this.reconcilePeriodSelection();
      this.notify();
    }
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Subscribes exclusively to sync connection status updates so background cloud/network
   * transitions do not destroy active forms or chart tooltips in the workspace.
   */
  public subscribeSyncStatus(listener: SyncStatusListener): () => void {
    this.syncStatusListeners.add(listener);
    return () => this.syncStatusListeners.delete(listener);
  }

  public getState(): AppState {
    return this.state;
  }

  public getUi(): StoreUiState {
    return this.ui;
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private notifySyncStatus(): void {
    for (const listener of this.syncStatusListeners) {
      listener(this.ui.syncStatus);
    }
  }

  private persist(): void {
    this.state.lastUpdated = new Date().toISOString();
    saveStateToLocalStorage(this.state);
    void saveStateToIndexedDb(this.state);
  }

  private reconcilePeriodSelection(): void {
    const currentMonth = getTodayIso().slice(0, 7);
    const months = getAvailableMonths(this.state.transactions);
    if (
      this.ui.selectedPeriod !== 'all' &&
      this.ui.selectedPeriod !== currentMonth &&
      !months.includes(this.ui.selectedPeriod)
    ) {
      this.ui.selectedPeriod = currentMonth;
    }
    if (this.ui.selectedPeriod !== 'all') {
      this.ui.budgetMonth = this.ui.selectedPeriod;
    } else if (
      !this.userSelectedBudgetMonth &&
      this.ui.budgetMonth !== currentMonth &&
      months.length > 0 &&
      !months.includes(this.ui.budgetMonth)
    ) {
      this.ui.budgetMonth = currentMonth;
    }
  }

  // ---- UI Navigation & Filters ----

  public setActiveTab(tab: AppTab): void {
    if (this.ui.activeTab === tab) return;
    this.ui.activeTab = tab;
    if (tab !== 'overview') {
      this.ui.isCustomizingLayout = false;
    }
    this.notify();
  }

  public setSelectedPeriod(period: string): void {
    this.ui.selectedPeriod = period;
    if (period !== 'all') {
      this.ui.budgetMonth = period;
      this.userSelectedBudgetMonth = false;
    }
    this.notify();
  }

  public setBudgetMonth(monthKey: string): void {
    this.ui.budgetMonth = monthKey;
    this.userSelectedBudgetMonth = true;
    this.notify();
  }

  private pendingLedgerFilter: {
    category?: string;
    type?: 'all' | 'expense' | 'income';
    search?: string;
  } | null = null;

  /**
   * Navigates directly to Transactions Ledger pre-filtered by category, type, or merchant search
   * (Monarch-style click-to-drill-down from Overview Category Breakdown, Recurring Bills, or Budgets).
   */
  public openLedgerFiltered(
    filter: { category?: string; type?: 'all' | 'expense' | 'income'; search?: string },
    period?: string
  ): void {
    this.pendingLedgerFilter = { ...filter };
    if (period) {
      this.ui.selectedPeriod = period;
      if (period !== 'all') {
        this.ui.budgetMonth = period;
      }
    }
    this.ui.activeTab = 'transactions';
    this.notify();
  }

  public consumePendingLedgerFilter(): {
    category?: string;
    type?: 'all' | 'expense' | 'income';
    search?: string;
  } | null {
    const next = this.pendingLedgerFilter;
    this.pendingLedgerFilter = null;
    return next;
  }

  public setPatternMode(mode: PatternMode): void {
    if (this.ui.patternMode === mode) return;
    this.ui.patternMode = mode;
    this.notify();
  }

  public setCustomizingLayout(active: boolean): void {
    if (this.ui.isCustomizingLayout === active) return;
    this.ui.isCustomizingLayout = active;
    this.notify();
  }

  public setSyncStatus(status: SyncStatusInfo): void {
    const prev = this.ui.syncStatus;
    const authChanged =
      prev.status !== status.status &&
      (prev.userEmail !== status.userEmail ||
        prev.configSource !== status.configSource ||
        prev.status === 'unconfigured' ||
        status.status === 'unconfigured');

    this.ui.syncStatus = status;
    this.notifySyncStatus();

    // Only re-render Sync view on meaningful auth/config state transitions, never wiping unrelated active forms
    if (authChanged && this.ui.activeTab === 'sync') {
      this.notify();
    }
  }

  // ---- Adaptive Keyword Learning ----

  private learnKeywordFromTransaction(description: string, category: string): string | null {
    if (shouldAutoCategorize(category)) return null;
    const keyword = extractMerchantKeyword(description);
    if (!keyword) return null;
    const existing = this.state.keywordRules[keyword];
    if (existing === category) return null;
    // Do not let a one-off Refund overwrite an established merchant shopping/dining rule
    if (existing && category.trim().toLowerCase() === 'refund') return null;

    this.state.keywordRules = {
      ...this.state.keywordRules,
      [keyword]: category,
    };
    return keyword;
  }

  // ---- Transactions CRUD ----

  public addTransaction(
    input: Omit<Transaction, 'id' | 'updatedAt'>
  ): { transaction: Transaction; learnedKeyword: string | null } {
    const now = new Date().toISOString();
    const canonicalDate = normalizeDate(input.date) ?? getTodayIso();
    const transaction: Transaction = {
      id: createId('tx'),
      date: canonicalDate,
      type: input.type,
      category: input.category.trim() || (input.type === 'income' ? 'Other Income' : 'Other'),
      description: input.description.trim() || 'Untitled Entry',
      amount: roundMoney(Math.abs(input.amount)),
      account: input.account.trim() || 'Checking',
      notes: input.notes.trim(),
      updatedAt: now,
    };

    this.state.transactions = [transaction, ...this.state.transactions].sort((a, b) =>
      b.date.localeCompare(a.date)
    );

    const learnedKeyword = this.learnKeywordFromTransaction(
      transaction.description,
      transaction.category
    );

    this.persist();
    this.reconcilePeriodSelection();
    void this.cloudBridge?.upsertTransaction(transaction);
    if (learnedKeyword) {
      void this.cloudBridge?.pushConfig(this.state);
    }
    this.notify();
    return { transaction, learnedKeyword };
  }

  public updateTransaction(
    id: string,
    patch: Omit<Transaction, 'id' | 'updatedAt'>
  ): { transaction: Transaction | null; learnedKeyword: string | null } {
    const idx = this.state.transactions.findIndex((t) => t.id === id);
    if (idx === -1) return { transaction: null, learnedKeyword: null };

    const canonicalDate = normalizeDate(patch.date) ?? this.state.transactions[idx]!.date;
    const updated: Transaction = {
      id,
      date: canonicalDate,
      type: patch.type,
      category: patch.category.trim() || (patch.type === 'income' ? 'Other Income' : 'Other'),
      description: patch.description.trim() || 'Untitled Entry',
      amount: roundMoney(Math.abs(patch.amount)),
      account: patch.account.trim() || 'Checking',
      notes: patch.notes.trim(),
      updatedAt: new Date().toISOString(),
    };

    const next = [...this.state.transactions];
    next[idx] = updated;
    next.sort((a, b) => b.date.localeCompare(a.date));
    this.state.transactions = next;

    const learnedKeyword = this.learnKeywordFromTransaction(
      updated.description,
      updated.category
    );

    this.persist();
    this.reconcilePeriodSelection();
    void this.cloudBridge?.upsertTransaction(updated);
    if (learnedKeyword) {
      void this.cloudBridge?.pushConfig(this.state);
    }
    this.notify();
    return { transaction: updated, learnedKeyword };
  }

  public deleteTransaction(id: string): void {
    const before = this.state.transactions.length;
    this.state.transactions = this.state.transactions.filter((t) => t.id !== id);
    if (this.state.transactions.length === before) return;

    this.state.deletedIds = {
      ...(this.state.deletedIds ?? {}),
      [id]: new Date().toISOString(),
    };
    this.persist();
    this.reconcilePeriodSelection();
    void this.cloudBridge?.deleteTransaction(id);
    this.notify();
  }

  /**
   * Quickly flips a single transaction between Expense and Income, adjusting fallback categories cleanly.
   */
  public toggleTransactionType(id: string): Transaction | null {
    const idx = this.state.transactions.findIndex((t) => t.id === id);
    if (idx === -1) return null;
    const current = this.state.transactions[idx]!;
    const nextType: TransactionType = current.type === 'income' ? 'expense' : 'income';
    const nextCategory =
      nextType === 'income' && current.category === 'Other'
        ? 'Other Income'
        : nextType === 'expense' && current.category === 'Other Income'
          ? 'Other'
          : current.category;

    const updated: Transaction = {
      ...current,
      type: nextType,
      category: nextCategory,
      updatedAt: new Date().toISOString(),
    };

    const next = [...this.state.transactions];
    next[idx] = updated;
    this.state.transactions = next;
    this.persist();
    void this.cloudBridge?.upsertTransaction(updated);
    this.notify();
    return updated;
  }

  /**
   * Bulk-reclassifies a list of transaction IDs (e.g., converting previously misclassified deposits
   * to Income in a single synced batch).
   */
  public bulkSetTransactionType(
    ids: readonly string[],
    nextType: TransactionType,
    overrideCategory?: string
  ): number {
    if (ids.length === 0) return 0;
    const idSet = new Set(ids);
    const now = new Date().toISOString();
    const modified: Transaction[] = [];

    this.state.transactions = this.state.transactions.map((tx) => {
      if (!idSet.has(tx.id)) return tx;
      let nextCat = overrideCategory ?? tx.category;
      if (!overrideCategory) {
        if (nextType === 'income' && tx.category === 'Other') nextCat = 'Other Income';
        if (nextType === 'expense' && tx.category === 'Other Income') nextCat = 'Other';
      }
      const updated: Transaction = {
        ...tx,
        type: nextType,
        category: nextCat,
        updatedAt: now,
      };
      modified.push(updated);
      return updated;
    });

    if (modified.length === 0) return 0;
    this.persist();
    if (this.cloudBridge?.upsertTransactionsBatch) {
      void this.cloudBridge.upsertTransactionsBatch(modified);
    } else {
      void this.cloudBridge?.pushFullState(this.state);
    }
    this.notify();
    return modified.length;
  }

  /**
   * Imports CSV transactions using multiset fingerprint counts in Merge mode so two legitimate
   * identical same-day transactions within a CSV are BOTH kept, while re-importing the same CSV
   * skips exact duplicates cleanly.
   */
  public importCsvTransactions(
    incoming: Omit<Transaction, 'id' | 'updatedAt'>[],
    mode: 'merge' | 'replace'
  ): CsvImportReport {
    const now = new Date().toISOString();

    if (mode === 'replace') {
      const next: Transaction[] = incoming.map((row) => ({
        ...row,
        date: normalizeDate(row.date) ?? row.date,
        id: createId('tx'),
        amount: roundMoney(Math.abs(row.amount)),
        updatedAt: now,
      }));
      next.sort((a, b) => b.date.localeCompare(a.date));
      this.state.transactions = next;
      this.persist();
      this.reconcilePeriodSelection();
      void this.cloudBridge?.pushFullState(this.state);
      this.notify();
      return {
        importedCount: next.length,
        skippedDuplicates: 0,
        mode: 'replace',
      };
    }

    const existingCounts = new Map<string, number>();
    for (const t of this.state.transactions) {
      const fp = computeTransactionFingerprint(t);
      existingCounts.set(fp, (existingCounts.get(fp) ?? 0) + 1);
    }

    const added: Transaction[] = [];
    let skippedDuplicates = 0;

    for (const row of incoming) {
      const normalized = {
        ...row,
        date: normalizeDate(row.date) ?? row.date,
        amount: roundMoney(Math.abs(row.amount)),
      };
      const fp = computeTransactionFingerprint(normalized);
      const remaining = existingCounts.get(fp) ?? 0;
      if (remaining > 0) {
        existingCounts.set(fp, remaining - 1);
        skippedDuplicates += 1;
        continue;
      }
      added.push({
        ...normalized,
        id: createId('tx'),
        updatedAt: now,
      });
    }

    if (added.length > 0) {
      this.state.transactions = [...added, ...this.state.transactions].sort((a, b) =>
        b.date.localeCompare(a.date)
      );
      this.persist();
      this.reconcilePeriodSelection();
      void this.cloudBridge?.pushFullState(this.state);
      this.notify();
    }

    return {
      importedCount: added.length,
      skippedDuplicates,
      mode: 'merge',
    };
  }

  // ---- Monthly Category Budgets ----

  public setCategoryBudget(category: string, limit: number): void {
    const key = category.trim();
    if (!key) return;
    const rounded = roundMoney(Math.max(0, limit));
    const current = this.state.budgets[key] ?? 0;
    if (rounded === current) return;

    const next = { ...this.state.budgets };
    if (rounded <= 0) {
      delete next[key];
    } else {
      next[key] = rounded;
      // Ensure custom budgeted category appears in the customizable categories catalog
      if (!this.state.categories.some((c) => c.name.toLowerCase() === key.toLowerCase())) {
        this.state.categories = [
          ...this.state.categories,
          { name: key, type: 'expense', emoticon: getCategoryEmoticon(key, this.state.categories) },
        ];
      }
    }
    this.state.budgets = next;
    this.persist();
    void this.cloudBridge?.pushConfig(this.state);
    this.notify();
  }

  // ---- Customizable Categories & Emoticons ----

  public addCategory(name: string, type: TransactionType, emoticon: string): { ok: boolean; error?: string } {
    const trimmed = name.trim();
    if (!trimmed) return { ok: false, error: 'Category name is required.' };
    if (this.state.categories.some((c) => c.name.toLowerCase() === trimmed.toLowerCase())) {
      return { ok: false, error: `Category "${trimmed}" already exists.` };
    }

    const entry: CategoryDefinition = {
      name: trimmed,
      type,
      emoticon: emoticon.trim() || (type === 'income' ? '💰' : '🏷️'),
    };
    this.state.categories = [...this.state.categories, entry];
    this.persist();
    void this.cloudBridge?.pushConfig(this.state);
    this.notify();
    return { ok: true };
  }

  public updateCategoryEmoticon(name: string, emoticon: string): void {
    const target = name.trim().toLowerCase();
    const cleanEmo = emoticon.trim();
    if (!target || !cleanEmo) return;

    let changed = false;
    this.state.categories = this.state.categories.map((c) => {
      if (c.name.toLowerCase() === target && c.emoticon !== cleanEmo) {
        changed = true;
        return { ...c, emoticon: cleanEmo };
      }
      return c;
    });

    if (!changed) return;
    this.persist();
    void this.cloudBridge?.pushConfig(this.state);
    this.notify();
  }

  public renameCategory(oldName: string, newName: string): { ok: boolean; error?: string } {
    const from = oldName.trim();
    const to = newName.trim();
    if (!from || !to) return { ok: false, error: 'Category name cannot be empty.' };
    if (from.toLowerCase() === 'other' || from.toLowerCase() === 'other income') {
      return { ok: false, error: `"${from}" is a system fallback category and cannot be renamed.` };
    }
    if (from === to) return { ok: true };
    if (
      from.toLowerCase() !== to.toLowerCase() &&
      this.state.categories.some((c) => c.name.toLowerCase() === to.toLowerCase())
    ) {
      return { ok: false, error: `Category "${to}" already exists.` };
    }

    let found = false;
    this.state.categories = this.state.categories.map((c) => {
      if (c.name.toLowerCase() === from.toLowerCase()) {
        found = true;
        return { ...c, name: to };
      }
      return c;
    });
    if (!found) return { ok: false, error: `Category "${from}" was not found.` };

    const now = new Date().toISOString();
    let txUpdated = false;
    this.state.transactions = this.state.transactions.map((tx) => {
      if (tx.category.toLowerCase() === from.toLowerCase()) {
        txUpdated = true;
        return { ...tx, category: to, updatedAt: now };
      }
      return tx;
    });

    // Migrate monthly budget cap under the renamed category
    const nextBudgets = { ...this.state.budgets };
    for (const [k, v] of Object.entries(this.state.budgets)) {
      if (k.toLowerCase() === from.toLowerCase()) {
        delete nextBudgets[k];
        nextBudgets[to] = v;
      }
    }
    this.state.budgets = nextBudgets;

    // Migrate keyword rules pointing to the old category name
    const nextRules: Record<string, string> = {};
    for (const [kw, cat] of Object.entries(this.state.keywordRules)) {
      nextRules[kw] = cat.toLowerCase() === from.toLowerCase() ? to : cat;
    }
    this.state.keywordRules = nextRules;

    this.persist();
    if (txUpdated) {
      void this.cloudBridge?.pushFullState(this.state);
    } else {
      void this.cloudBridge?.pushConfig(this.state);
    }
    this.notify();
    return { ok: true };
  }

  public deleteCategory(name: string): { ok: boolean; error?: string } {
    const target = name.trim();
    const targetLower = target.toLowerCase();
    if (targetLower === 'other' || targetLower === 'other income') {
      return { ok: false, error: `"${target}" is a required fallback category.` };
    }

    const existing = this.state.categories.find((c) => c.name.toLowerCase() === targetLower);
    if (!existing) return { ok: false, error: 'Category not found.' };

    const fallbackCat = existing.type === 'income' ? 'Other Income' : 'Other';
    this.state.categories = this.state.categories.filter(
      (c) => c.name.toLowerCase() !== targetLower
    );

    const now = new Date().toISOString();
    let txUpdated = false;
    this.state.transactions = this.state.transactions.map((tx) => {
      if (tx.category.toLowerCase() === targetLower) {
        txUpdated = true;
        return { ...tx, category: fallbackCat, updatedAt: now };
      }
      return tx;
    });

    const nextBudgets = { ...this.state.budgets };
    for (const k of Object.keys(nextBudgets)) {
      if (k.toLowerCase() === targetLower) delete nextBudgets[k];
    }
    this.state.budgets = nextBudgets;

    const nextRules = { ...this.state.keywordRules };
    for (const [kw, cat] of Object.entries(nextRules)) {
      if (cat.toLowerCase() === targetLower) delete nextRules[kw];
    }
    this.state.keywordRules = nextRules;

    this.persist();
    if (txUpdated) {
      void this.cloudBridge?.pushFullState(this.state);
    } else {
      void this.cloudBridge?.pushConfig(this.state);
    }
    this.notify();
    return { ok: true };
  }

  public resetDefaultCategories(): void {
    this.state.categories = DEFAULT_CATEGORIES.map((c) => ({ ...c }));
    this.persist();
    void this.cloudBridge?.pushConfig(this.state);
    this.notify();
  }

  // ---- Net Worth, Debt & Retirement Accounts ----

  public addAccount(input: Omit<NetWorthAccount, 'id' | 'updatedAt'>): NetWorthAccount {
    const account: NetWorthAccount = {
      id: createId('nw'),
      group: input.group,
      subtype: input.subtype,
      name: input.name.trim() || `${input.subtype} Account`,
      balance: roundMoney(Math.max(0, input.balance)),
      apr: Number.isFinite(input.apr) ? Number(input.apr.toFixed(2)) : 0,
      limit: roundMoney(Math.max(0, input.limit)),
      notes: input.notes.trim(),
      updatedAt: new Date().toISOString(),
    };
    this.state.netWorthAccounts = [...this.state.netWorthAccounts, account];
    this.persist();
    void this.cloudBridge?.upsertAccount(account);
    this.notify();
    return account;
  }

  public updateAccount(
    id: string,
    patch: Omit<NetWorthAccount, 'id' | 'updatedAt'>
  ): NetWorthAccount | null {
    const idx = this.state.netWorthAccounts.findIndex((a) => a.id === id);
    if (idx === -1) return null;

    const updated: NetWorthAccount = {
      id,
      group: patch.group,
      subtype: patch.subtype,
      name: patch.name.trim() || `${patch.subtype} Account`,
      balance: roundMoney(Math.max(0, patch.balance)),
      apr: Number.isFinite(patch.apr) ? Number(patch.apr.toFixed(2)) : 0,
      limit: roundMoney(Math.max(0, patch.limit)),
      notes: patch.notes.trim(),
      updatedAt: new Date().toISOString(),
    };

    const next = [...this.state.netWorthAccounts];
    next[idx] = updated;
    this.state.netWorthAccounts = next;
    this.persist();
    void this.cloudBridge?.upsertAccount(updated);
    this.notify();
    return updated;
  }

  public deleteAccount(id: string): void {
    const before = this.state.netWorthAccounts.length;
    this.state.netWorthAccounts = this.state.netWorthAccounts.filter((a) => a.id !== id);
    if (this.state.netWorthAccounts.length === before) return;

    this.state.deletedIds = {
      ...(this.state.deletedIds ?? {}),
      [id]: new Date().toISOString(),
    };
    this.persist();
    void this.cloudBridge?.deleteAccount(id);
    this.notify();
  }

  // ---- Keyword Rules ----

  public setKeywordRule(keyword: string, category: string): boolean {
    const kw = keyword.trim().toLowerCase();
    const cat = category.trim();
    if (!kw || !cat) return false;
    this.state.keywordRules = {
      ...this.state.keywordRules,
      [kw]: cat,
    };
    this.persist();
    void this.cloudBridge?.pushConfig(this.state);
    this.notify();
    return true;
  }

  public deleteKeywordRule(keyword: string): void {
    const kw = keyword.trim().toLowerCase();
    if (!(kw in this.state.keywordRules)) return;
    const next = { ...this.state.keywordRules };
    delete next[kw];
    this.state.keywordRules = next;
    this.persist();
    void this.cloudBridge?.pushConfig(this.state);
    this.notify();
  }

  public resetDefaultKeywordRules(): void {
    this.state.keywordRules = { ...DEFAULT_KEYWORD_RULES };
    this.persist();
    void this.cloudBridge?.pushConfig(this.state);
    this.notify();
  }

  /**
   * Resolves whether a category name belongs to 'income' or 'expense' using the user's
   * customizable categories catalog (with fallback heuristics for legacy categories).
   */
  private resolveCategoryType(categoryName: string): TransactionType {
    const lower = categoryName.trim().toLowerCase();
    const def = this.state.categories.find((c) => c.name.trim().toLowerCase() === lower);
    if (def) return def.type;
    if (
      /^(?:salary|payroll|freelance|bonus|dividends?|interest|refund|gift|income|other income|reimbursement|deposit)$/i.test(
        lower
      )
    ) {
      return 'income';
    }
    return 'expense';
  }

  /**
   * Splits keywordRules into type-safe dictionaries so expense rules never overwrite income
   * deposits/refunds and income rules never overwrite expenses.
   */
  private splitRulesByType(): {
    expenseRules: Record<string, string>;
    incomeRules: Record<string, string>;
  } {
    const expenseRules: Record<string, string> = {};
    const incomeRules: Record<string, string> = {};
    for (const [kw, cat] of Object.entries(this.state.keywordRules)) {
      if (this.resolveCategoryType(cat) === 'income') {
        incomeRules[kw] = cat;
      } else {
        expenseRules[kw] = cat;
      }
    }
    return { expenseRules, incomeRules };
  }

  private isUncategorizedCategory(category: string, type: TransactionType): boolean {
    if (shouldAutoCategorize(category)) return true;
    const lower = category.trim().toLowerCase();
    return type === 'income' && lower === 'other income';
  }

  /**
   * Pure preview of which existing transactions will be updated by current Adaptive Keyword Rules.
   * Preserves transaction type, amount, date, and IDs; enforces strict Income/Expense type safety.
   */
  public previewKeywordRuleApplication(options: KeywordRuleApplyOptions): {
    matches: KeywordRuleMatchPreview[];
    skippedTypeConflictCount: number;
    scopedCount: number;
  } {
    const scoped = filterTransactionsByPeriod(this.state.transactions, options.scope);
    const { expenseRules, incomeRules } = this.splitRulesByType();
    const matches: KeywordRuleMatchPreview[] = [];
    let skippedTypeConflictCount = 0;

    for (const tx of scoped) {
      if (
        options.mode === 'uncategorized_only' &&
        !this.isUncategorizedCategory(tx.category, tx.type)
      ) {
        continue;
      }

      const compatibleRules = tx.type === 'income' ? incomeRules : expenseRules;
      const matched = matchKeywordRuleDetail(tx.description, compatibleRules);
      if (!matched) {
        // Check if an opposite-type rule existed (for transparent conflict reporting)
        const anyMatch = matchKeywordRuleDetail(tx.description, this.state.keywordRules);
        if (anyMatch && anyMatch.category.toLowerCase() !== tx.category.trim().toLowerCase()) {
          skippedTypeConflictCount += 1;
        }
        continue;
      }

      if (matched.category.trim().toLowerCase() === tx.category.trim().toLowerCase()) {
        continue;
      }

      matches.push({
        transaction: tx,
        oldCategory: tx.category,
        newCategory: matched.category,
        matchedKeyword: matched.keyword,
      });
    }

    return {
      matches,
      skippedTypeConflictCount,
      scopedCount: scoped.length,
    };
  }

  /**
   * Retroactively applies Adaptive Keyword Rules to previously recorded transactions in a single
   * atomic batch without modifying transaction types, amounts, dates, or triggering recursive rule learning.
   */
  public applyKeywordRulesToTransactions(
    options: KeywordRuleApplyOptions
  ): KeywordRuleApplyResult {
    const preview = this.previewKeywordRuleApplication(options);
    if (preview.matches.length === 0) {
      return {
        updatedCount: 0,
        unchangedCount: preview.scopedCount,
        skippedTypeConflictCount: preview.skippedTypeConflictCount,
      };
    }

    const patchById = new Map<string, string>();
    for (const m of preview.matches) {
      patchById.set(m.transaction.id, m.newCategory);
    }

    const now = new Date().toISOString();
    const modified: Transaction[] = [];

    this.state.transactions = this.state.transactions.map((tx) => {
      const nextCategory = patchById.get(tx.id);
      if (!nextCategory) return tx;
      const updated: Transaction = {
        ...tx,
        category: nextCategory,
        updatedAt: now,
      };
      modified.push(updated);
      return updated;
    });

    this.persist();
    if (this.cloudBridge?.upsertTransactionsBatch) {
      void this.cloudBridge.upsertTransactionsBatch(modified);
    } else {
      void this.cloudBridge?.pushFullState(this.state);
    }
    this.notify();

    return {
      updatedCount: modified.length,
      unchangedCount: preview.scopedCount - modified.length,
      skippedTypeConflictCount: preview.skippedTypeConflictCount,
    };
  }

  // ---- Overview Dashboard Layout Customizer ----

  public swapDashboardSections(sourceId: DashboardSectionId, targetId: DashboardSectionId): void {
    if (sourceId === targetId) return;
    const next = this.state.dashboardLayout.map((s) => ({ ...s }));
    const srcIdx = next.findIndex((s) => s.id === sourceId);
    const dstIdx = next.findIndex((s) => s.id === targetId);
    if (srcIdx === -1 || dstIdx === -1) return;

    const temp = next[srcIdx]!;
    next[srcIdx] = next[dstIdx]!;
    next[dstIdx] = temp;

    this.state.dashboardLayout = next;
    this.persist();
    void this.cloudBridge?.pushConfig(this.state);
    this.notify();
  }

  public moveDashboardSection(id: DashboardSectionId, direction: 'up' | 'down'): void {
    const next = this.state.dashboardLayout.map((s) => ({ ...s }));
    const idx = next.findIndex((s) => s.id === id);
    if (idx === -1) return;
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= next.length) return;

    const temp = next[idx]!;
    next[idx] = next[targetIdx]!;
    next[targetIdx] = temp;

    this.state.dashboardLayout = next;
    this.persist();
    void this.cloudBridge?.pushConfig(this.state);
    this.notify();
  }

  public toggleDashboardSection(id: DashboardSectionId, visible: boolean): void {
    this.state.dashboardLayout = this.state.dashboardLayout.map((s) =>
      s.id === id ? { ...s, visible } : s
    );
    this.persist();
    void this.cloudBridge?.pushConfig(this.state);
    this.notify();
  }

  public resetDashboardLayout(): void {
    this.state.dashboardLayout = DEFAULT_DASHBOARD_LAYOUT.map((s) => ({ ...s }));
    this.persist();
    void this.cloudBridge?.pushConfig(this.state);
    this.notify();
  }

  // ---- Sync, Sample Data & Reset ----

  public applySyncState(incoming: AppState, mode: 'merge' | 'replace'): MergeSummary {
    if (mode === 'replace') {
      this.state = {
        ...incoming,
        version: 2,
        lastUpdated: new Date().toISOString(),
      };
      this.persist();
      this.reconcilePeriodSelection();
      void this.cloudBridge?.pushFullState(this.state);
      this.notify();
      return {
        merged: this.state,
        addedTransactions: incoming.transactions.length,
        updatedTransactions: 0,
        skippedDuplicates: 0,
        mergedAccounts: incoming.netWorthAccounts.length,
        mergedRules: Object.keys(incoming.keywordRules).length,
      };
    }

    const summary = mergeAppStates(this.state, incoming);
    this.state = summary.merged;
    this.persist();
    this.reconcilePeriodSelection();
    void this.cloudBridge?.pushFullState(this.state);
    this.notify();
    return summary;
  }

  /**
   * Used exclusively when Firebase Realtime snapshots arrive from another device.
   */
  public applyRemoteCloudSnapshot(remoteState: AppState): void {
    this.state = remoteState;
    saveStateToLocalStorage(this.state);
    void saveStateToIndexedDb(this.state);
    this.reconcilePeriodSelection();
    this.notify();
  }

  public loadSampleData(): void {
    this.state = createSampleState();
    this.persist();
    this.ui.selectedPeriod = '2026-12';
    this.ui.budgetMonth = '2026-12';
    this.userSelectedBudgetMonth = false;
    void this.cloudBridge?.pushFullState(this.state);
    this.notify();
  }

  /**
   * Resets app data cleanly either for a New Year refresh (clearing transactions while preserving
   * custom keyword rules, categories/emoticons, budget caps, and dashboard layout) or a full factory reset.
   */
  public resetAppData(options: ResetAppOptions): void {
    const now = new Date().toISOString();

    if (options.mode === 'factory_reset') {
      this.state = createEmptyState();
    } else {
      this.state = {
        ...this.state,
        version: 2,
        lastUpdated: now,
        transactions: [],
        netWorthAccounts: options.clearNetWorth ? [] : this.state.netWorthAccounts,
        budgets: options.clearBudgets ? {} : this.state.budgets,
        deletedIds: {},
      };
    }

    this.persist();
    const currentMonth = getTodayIso().slice(0, 7);
    this.ui.selectedPeriod = currentMonth;
    this.ui.budgetMonth = currentMonth;
    this.userSelectedBudgetMonth = false;
    void this.cloudBridge?.pushFullState(this.state);
    this.notify();
  }

  public clearAllData(): void {
    this.resetAppData({ mode: 'factory_reset' });
  }
}
