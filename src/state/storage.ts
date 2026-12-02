import {
  ASSET_SUBTYPES,
  createEmptyState,
  DEFAULT_CATEGORIES,
  DEFAULT_DASHBOARD_LAYOUT,
  DEFAULT_KEYWORD_RULES,
  getCategoryEmoticon,
  LIABILITY_SUBTYPES,
} from '../constants';
import type {
  AccountSubtype,
  AppState,
  CategoryDefinition,
  DashboardSectionConfig,
  DashboardSectionId,
  NetWorthAccount,
  Transaction,
} from '../types';
import { roundMoney } from '../utils/currency';
import { normalizeDate } from '../utils/date';

export const LOCAL_STORAGE_KEY = 'antigravity_budget_v2';
const IDB_NAME = 'antigravity_budget_db';
const IDB_STORE = 'snapshots';
const IDB_KEY = 'current_state';

const VALID_SECTION_IDS: ReadonlySet<DashboardSectionId> = new Set([
  'networth_snapshot',
  'insights',
  'charts',
  'patterns',
]);

const VALID_SUBTYPES: ReadonlySet<string> = new Set([
  ...ASSET_SUBTYPES,
  ...LIABILITY_SUBTYPES,
]);

/**
 * Normalizes and validates any loaded or imported AppState object into strict v2 shape.
 */
export function sanitizeAppState(raw: unknown): AppState {
  const fallback = createEmptyState();
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Record<string, unknown>;

  const transactions: Transaction[] = [];
  const seenTxIds = new Set<string>();
  if (Array.isArray(obj.transactions)) {
    for (const item of obj.transactions) {
      if (!item || typeof item !== 'object') continue;
      const t = item as Record<string, unknown>;
      const date = typeof t.date === 'string' ? normalizeDate(t.date) : null;
      if (!date) continue;
      const amount = roundMoney(Math.abs(Number(t.amount ?? 0)));
      if (!Number.isFinite(amount) || amount <= 0) continue;
      const type = t.type === 'income' ? 'income' : 'expense';
      let id = typeof t.id === 'string' && t.id.trim() ? t.id.trim() : '';
      if (!id || seenTxIds.has(id)) {
        let seq = transactions.length + 1;
        while (seenTxIds.has(`tx_${seq}`)) seq += 1;
        id = `tx_${seq}`;
      }
      seenTxIds.add(id);
      transactions.push({
        id,
        date,
        type,
        category:
          typeof t.category === 'string' && t.category.trim()
            ? t.category.trim()
            : type === 'income'
              ? 'Other Income'
              : 'Other',
        description:
          typeof t.description === 'string' && t.description.trim()
            ? t.description.trim()
            : 'Untitled Entry',
        amount,
        account: typeof t.account === 'string' && t.account.trim() ? t.account.trim() : 'Checking',
        notes: typeof t.notes === 'string' ? t.notes : '',
        updatedAt: typeof t.updatedAt === 'string' ? t.updatedAt : undefined,
      });
    }
  }

  const budgets: Record<string, number> = {};
  if (obj.budgets && typeof obj.budgets === 'object' && !Array.isArray(obj.budgets)) {
    for (const [k, v] of Object.entries(obj.budgets as Record<string, unknown>)) {
      const key = k.trim();
      const num = roundMoney(Math.max(0, Number(v ?? 0)));
      if (key && Number.isFinite(num) && num > 0) {
        budgets[key] = num;
      }
    }
  }

  const netWorthAccounts: NetWorthAccount[] = [];
  const seenAccIds = new Set<string>();
  if (Array.isArray(obj.netWorthAccounts)) {
    for (const item of obj.netWorthAccounts) {
      if (!item || typeof item !== 'object') continue;
      const a = item as Record<string, unknown>;
      const group = a.group === 'liability' ? 'liability' : 'asset';
      const rawSubtype = typeof a.subtype === 'string' ? a.subtype : '';
      const subtype: AccountSubtype = VALID_SUBTYPES.has(rawSubtype)
        ? (rawSubtype as AccountSubtype)
        : group === 'asset'
          ? 'Other Asset'
          : 'Other Loan';
      let id = typeof a.id === 'string' && a.id.trim() ? a.id.trim() : '';
      if (!id || seenAccIds.has(id)) {
        let seq = netWorthAccounts.length + 1;
        while (seenAccIds.has(`nw_${seq}`)) seq += 1;
        id = `nw_${seq}`;
      }
      seenAccIds.add(id);
      netWorthAccounts.push({
        id,
        group,
        subtype,
        name:
          typeof a.name === 'string' && a.name.trim() ? a.name.trim() : `${subtype} Account`,
        balance: roundMoney(Math.max(0, Number(a.balance ?? 0))),
        apr: Number.isFinite(Number(a.apr)) ? Number(Number(a.apr).toFixed(2)) : 0,
        limit: roundMoney(Math.max(0, Number(a.limit ?? 0))),
        notes: typeof a.notes === 'string' ? a.notes : '',
        updatedAt: typeof a.updatedAt === 'string' ? a.updatedAt : undefined,
      });
    }
  }

  const keywordRules: Record<string, string> = {};
  if (obj.keywordRules && typeof obj.keywordRules === 'object' && !Array.isArray(obj.keywordRules)) {
    for (const [k, v] of Object.entries(obj.keywordRules as Record<string, unknown>)) {
      const kw = k.trim().toLowerCase();
      const cat = typeof v === 'string' ? v.trim() : '';
      if (kw && cat) keywordRules[kw] = cat;
    }
  } else {
    Object.assign(keywordRules, DEFAULT_KEYWORD_RULES);
  }

  const dashboardLayout = normalizeDashboardLayout(obj.dashboardLayout);
  const categories = normalizeCategories(obj.categories);

  const deletedIds: Record<string, string> = {};
  if (obj.deletedIds && typeof obj.deletedIds === 'object' && !Array.isArray(obj.deletedIds)) {
    for (const [id, ts] of Object.entries(obj.deletedIds as Record<string, unknown>)) {
      if (id && typeof ts === 'string') deletedIds[id] = ts;
    }
  }

  return {
    version: 2,
    lastUpdated: typeof obj.lastUpdated === 'string' ? obj.lastUpdated : new Date().toISOString(),
    transactions,
    budgets,
    netWorthAccounts,
    keywordRules,
    dashboardLayout,
    categories,
    deletedIds,
  };
}

export function normalizeCategories(raw: unknown): CategoryDefinition[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return DEFAULT_CATEGORIES.map((c) => ({ ...c }));
  }

  const result: CategoryDefinition[] = [];
  const seen = new Set<string>();

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const type = obj.type === 'income' ? 'income' : 'expense';
    const emoticon =
      typeof obj.emoticon === 'string' && obj.emoticon.trim()
        ? obj.emoticon.trim()
        : getCategoryEmoticon(name);
    result.push({ name, type, emoticon });
  }

  // Always guarantee fallback categories exist
  if (!seen.has('other')) {
    result.push({ name: 'Other', type: 'expense', emoticon: '📦' });
  }
  if (!seen.has('other income')) {
    result.push({ name: 'Other Income', type: 'income', emoticon: '💰' });
  }

  return result;
}

export function normalizeDashboardLayout(raw: unknown): DashboardSectionConfig[] {
  const defaultMap = new Map(DEFAULT_DASHBOARD_LAYOUT.map((s) => [s.id, s]));
  const result: DashboardSectionConfig[] = [];
  const seen = new Set<DashboardSectionId>();

  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const id = obj.id as DashboardSectionId;
      if (!VALID_SECTION_IDS.has(id) || seen.has(id)) continue;
      seen.add(id);
      const base = defaultMap.get(id)!;
      result.push({
        id,
        label: typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : base.label,
        visible: typeof obj.visible === 'boolean' ? obj.visible : true,
      });
    }
  }

  // Append any missing canonical sections so upgrades never lose panels
  for (const def of DEFAULT_DASHBOARD_LAYOUT) {
    if (!seen.has(def.id)) {
      result.push({ ...def });
    }
  }

  return result;
}

export function loadStateFromLocalStorage(): AppState {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return createEmptyState();
    return sanitizeAppState(JSON.parse(raw));
  } catch {
    return createEmptyState();
  }
}

export function saveStateToLocalStorage(state: AppState): void {
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota errors; IndexedDB mirror serves as backup
  }
}

function openIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(IDB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveStateToIndexedDb(state: AppState): Promise<void> {
  const db = await openIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const done = (): void => {
      try {
        db.close();
      } catch {
        // Ignore close errors
      }
      resolve();
    };
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(state, IDB_KEY);
      tx.oncomplete = done;
      tx.onerror = done;
      tx.onabort = done;
    } catch {
      done();
    }
  });
}

export async function loadStateFromIndexedDb(): Promise<AppState | null> {
  const db = await openIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    const finish = (val: AppState | null): void => {
      try {
        db.close();
      } catch {
        // Ignore close errors
      }
      resolve(val);
    };
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => finish(req.result ? sanitizeAppState(req.result) : null);
      req.onerror = () => finish(null);
      tx.onabort = () => finish(null);
    } catch {
      finish(null);
    }
  });
}
