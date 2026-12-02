import { sanitizeAppState } from '../state/storage';
import type { AppState, NetWorthAccount, Transaction } from '../types';
import { computeTransactionFingerprint } from '../utils/csv';

export const SYNC_CODE_PREFIX = 'AGB2:';

export interface MergeSummary {
  merged: AppState;
  addedTransactions: number;
  updatedTransactions: number;
  skippedDuplicates: number;
  mergedAccounts: number;
  mergedRules: number;
}

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToUtf8(base64: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Encodes the full AppState (including Japanese text & kaomoji safely) into an AGB2:<base64> Sync Code.
 */
export function encodeSyncCode(state: AppState): string {
  const payload: AppState = {
    version: 2,
    lastUpdated: state.lastUpdated || new Date().toISOString(),
    transactions: state.transactions,
    budgets: state.budgets,
    netWorthAccounts: state.netWorthAccounts,
    keywordRules: state.keywordRules,
    dashboardLayout: state.dashboardLayout,
  };
  return `${SYNC_CODE_PREFIX}${utf8ToBase64(JSON.stringify(payload))}`;
}

/**
 * Decodes and validates an AGB2:<base64> Sync Code into a sanitized AppState.
 */
export function decodeSyncCode(rawCode: string): AppState {
  const trimmed = rawCode.trim();
  if (!trimmed.startsWith(SYNC_CODE_PREFIX)) {
    throw new Error('Invalid sync code format — expected code starting with "AGB2:".');
  }
  const encoded = trimmed.slice(SYNC_CODE_PREFIX.length).replace(/\s+/g, '');
  if (!encoded) {
    throw new Error('Sync code payload is empty.');
  }

  let parsed: unknown;
  try {
    const json = base64ToUtf8(encoded);
    parsed = JSON.parse(json);
  } catch {
    throw new Error('Could not decode sync code. Make sure the entire token was copied.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Decoded sync payload is malformed.');
  }
  return sanitizeAppState(parsed);
}

/**
 * Serializes AppState to a human-readable .json Snapshot string.
 */
export function exportJsonSnapshot(state: AppState): string {
  const payload: AppState = {
    version: 2,
    lastUpdated: state.lastUpdated || new Date().toISOString(),
    transactions: state.transactions,
    budgets: state.budgets,
    netWorthAccounts: state.netWorthAccounts,
    keywordRules: state.keywordRules,
    dashboardLayout: state.dashboardLayout,
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Parses and validates an imported .json Snapshot file.
 */
export function parseJsonSnapshot(jsonText: string): AppState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('Invalid JSON file — please choose an Anti-Gravity Budget .json snapshot.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Snapshot must be a valid Anti-Gravity Budget state object.');
  }
  const record = parsed as Record<string, unknown>;
  if (!Array.isArray(record.transactions) && !Array.isArray(record.netWorthAccounts)) {
    throw new Error('JSON file does not look like an Anti-Gravity Budget snapshot.');
  }
  return sanitizeAppState(parsed);
}

function isNewerTimestamp(a?: string, b?: string): boolean {
  if (!a) return false;
  if (!b) return true;
  return a.localeCompare(b) > 0;
}

/**
 * Deduplicating last-write-wins state merger for Stage 1 (Sync Code / JSON) and Stage 2 initial sync.
 */
export function mergeAppStates(local: AppState, incoming: AppState): MergeSummary {
  const txById = new Map<string, Transaction>();
  const txFingerprints = new Set<string>();

  for (const tx of local.transactions) {
    txById.set(tx.id, { ...tx });
    txFingerprints.add(computeTransactionFingerprint(tx));
  }

  let addedTransactions = 0;
  let updatedTransactions = 0;
  let skippedDuplicates = 0;

  for (const inc of incoming.transactions) {
    const existingById = txById.get(inc.id);
    if (existingById) {
      if (isNewerTimestamp(inc.updatedAt, existingById.updatedAt)) {
        txById.set(inc.id, { ...inc });
        updatedTransactions += 1;
      } else {
        skippedDuplicates += 1;
      }
      continue;
    }

    const fp = computeTransactionFingerprint(inc);
    if (txFingerprints.has(fp)) {
      skippedDuplicates += 1;
      continue;
    }

    txById.set(inc.id, { ...inc });
    txFingerprints.add(fp);
    addedTransactions += 1;
  }

  // Merge Net Worth accounts by ID or normalized (group|subtype|name)
  const accountById = new Map<string, NetWorthAccount>();
  const accountKeyToId = new Map<string, string>();

  const accountKey = (a: NetWorthAccount): string =>
    `${a.group}|${a.subtype.toLowerCase()}|${a.name.trim().toLowerCase()}`;

  for (const acc of local.netWorthAccounts) {
    accountById.set(acc.id, { ...acc });
    accountKeyToId.set(accountKey(acc), acc.id);
  }

  let mergedAccounts = 0;
  for (const inc of incoming.netWorthAccounts) {
    const existingById = accountById.get(inc.id);
    if (existingById) {
      if (isNewerTimestamp(inc.updatedAt, existingById.updatedAt)) {
        accountById.set(inc.id, { ...inc });
        mergedAccounts += 1;
      }
      continue;
    }
    const existingIdByKey = accountKeyToId.get(accountKey(inc));
    if (existingIdByKey) {
      const existing = accountById.get(existingIdByKey)!;
      if (isNewerTimestamp(inc.updatedAt, existing.updatedAt)) {
        accountById.set(existingIdByKey, { ...inc, id: existingIdByKey });
        mergedAccounts += 1;
      }
      continue;
    }
    accountById.set(inc.id, { ...inc });
    accountKeyToId.set(accountKey(inc), inc.id);
    mergedAccounts += 1;
  }

  const incomingIsNewer = isNewerTimestamp(incoming.lastUpdated, local.lastUpdated);

  // Merge budgets & keyword rules (newer device wins on key collisions)
  const budgets = incomingIsNewer
    ? { ...local.budgets, ...incoming.budgets }
    : { ...incoming.budgets, ...local.budgets };

  const keywordRules = incomingIsNewer
    ? { ...local.keywordRules, ...incoming.keywordRules }
    : { ...incoming.keywordRules, ...local.keywordRules };

  const mergedRules = Object.keys(incoming.keywordRules).filter(
    (k) => !(k in local.keywordRules)
  ).length;

  const dashboardLayout = incomingIsNewer
    ? incoming.dashboardLayout.map((s) => ({ ...s }))
    : local.dashboardLayout.map((s) => ({ ...s }));

  const merged: AppState = {
    version: 2,
    lastUpdated: new Date().toISOString(),
    transactions: Array.from(txById.values()).sort((a, b) => b.date.localeCompare(a.date)),
    budgets,
    netWorthAccounts: Array.from(accountById.values()),
    keywordRules,
    dashboardLayout,
    deletedIds: { ...(local.deletedIds ?? {}), ...(incoming.deletedIds ?? {}) },
  };

  return {
    merged,
    addedTransactions,
    updatedTransactions,
    skippedDuplicates,
    mergedAccounts,
    mergedRules,
  };
}
