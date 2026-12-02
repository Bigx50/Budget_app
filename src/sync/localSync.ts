import { sanitizeAppState } from '../state/storage';
import type { AppState, NetWorthAccount, Transaction } from '../types';
import { computeTransactionFingerprint } from '../utils/csv';

export const SYNC_CODE_PREFIX = 'AGB2:';
const TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000;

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

function pruneTombstones(raw?: Record<string, string>): Record<string, string> {
  if (!raw) return {};
  const cutoff = Date.now() - TOMBSTONE_TTL_MS;
  const pruned: Record<string, string> = {};
  for (const [id, ts] of Object.entries(raw)) {
    const parsed = Date.parse(ts);
    if (id && Number.isFinite(parsed) && parsed >= cutoff) {
      pruned[id] = ts;
    }
  }
  return pruned;
}

/**
 * Encodes the full AppState (including Japanese text, kaomoji, and active tombstones)
 * into an AGB2:<base64> Sync Code.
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
    categories: state.categories,
    deletedIds: pruneTombstones(state.deletedIds),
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
    categories: state.categories,
    deletedIds: pruneTombstones(state.deletedIds),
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

function parseTs(iso?: string): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function isNewerTimestamp(a?: string, b?: string): boolean {
  const aMs = parseTs(a);
  if (aMs === 0) return false;
  const bMs = parseTs(b);
  return aMs > bMs;
}

function isDeletedByTombstone(id: string, itemUpdatedAt: string | undefined, tombstones: Record<string, string>): boolean {
  const deletedAt = tombstones[id];
  if (!deletedAt) return false;
  return parseTs(deletedAt) >= parseTs(itemUpdatedAt);
}

/**
 * Deduplicating last-write-wins state merger honoring deletedIds tombstones and multiset
 * fingerprint counts (so two legitimate identical same-day transactions are preserved).
 */
export function mergeAppStates(local: AppState, incoming: AppState): MergeSummary {
  // Combine tombstones keeping the newest deletion timestamp per ID
  const combinedDeleted: Record<string, string> = {};
  for (const [id, ts] of Object.entries(pruneTombstones(local.deletedIds))) {
    combinedDeleted[id] = ts;
  }
  for (const [id, ts] of Object.entries(pruneTombstones(incoming.deletedIds))) {
    if (!combinedDeleted[id] || isNewerTimestamp(ts, combinedDeleted[id])) {
      combinedDeleted[id] = ts;
    }
  }

  const txById = new Map<string, Transaction>();
  // Multiset count of fingerprints from surviving local transactions only
  const localFingerprintCounts = new Map<string, number>();

  for (const tx of local.transactions) {
    if (isDeletedByTombstone(tx.id, tx.updatedAt, combinedDeleted)) continue;
    txById.set(tx.id, { ...tx });
    const fp = computeTransactionFingerprint(tx);
    localFingerprintCounts.set(fp, (localFingerprintCounts.get(fp) ?? 0) + 1);
  }

  let addedTransactions = 0;
  let updatedTransactions = 0;
  let skippedDuplicates = 0;

  for (const inc of incoming.transactions) {
    if (isDeletedByTombstone(inc.id, inc.updatedAt, combinedDeleted)) continue;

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
    const localMatchesRemaining = localFingerprintCounts.get(fp) ?? 0;
    if (localMatchesRemaining > 0) {
      // Consume one matching local copy without dropping distinct identical incoming items
      localFingerprintCounts.set(fp, localMatchesRemaining - 1);
      skippedDuplicates += 1;
      continue;
    }

    txById.set(inc.id, { ...inc });
    addedTransactions += 1;
  }

  // Merge Net Worth accounts by ID or normalized (group|subtype|name), honoring tombstones
  const accountById = new Map<string, NetWorthAccount>();
  const accountKeyToId = new Map<string, string>();

  const accountKey = (a: NetWorthAccount): string =>
    `${a.group}|${a.subtype.toLowerCase()}|${a.name.trim().toLowerCase()}`;

  for (const acc of local.netWorthAccounts) {
    if (isDeletedByTombstone(acc.id, acc.updatedAt, combinedDeleted)) continue;
    accountById.set(acc.id, { ...acc });
    accountKeyToId.set(accountKey(acc), acc.id);
  }

  let mergedAccounts = 0;
  for (const inc of incoming.netWorthAccounts) {
    if (isDeletedByTombstone(inc.id, inc.updatedAt, combinedDeleted)) continue;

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

  // Merge categories preserving custom categories from both devices; newer device wins emoticon collisions
  const primaryCats = incomingIsNewer ? incoming.categories : local.categories;
  const secondaryCats = incomingIsNewer ? local.categories : incoming.categories;
  const catMap = new Map(primaryCats.map((c) => [c.name.toLowerCase(), { ...c }]));
  for (const c of secondaryCats) {
    const key = c.name.toLowerCase();
    if (!catMap.has(key)) catMap.set(key, { ...c });
  }
  const categories = Array.from(catMap.values());

  const merged: AppState = {
    version: 2,
    lastUpdated: new Date().toISOString(),
    transactions: Array.from(txById.values()).sort((a, b) => b.date.localeCompare(a.date)),
    budgets,
    netWorthAccounts: Array.from(accountById.values()),
    keywordRules,
    dashboardLayout,
    categories,
    deletedIds: combinedDeleted,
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
