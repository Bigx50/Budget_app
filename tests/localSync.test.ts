import { describe, expect, it } from 'vitest';
import { createEmptyState, createSampleState } from '../src/constants';
import {
  decodeSyncCode,
  encodeSyncCode,
  exportJsonSnapshot,
  mergeAppStates,
  parseJsonSnapshot,
  SYNC_CODE_PREFIX,
} from '../src/sync/localSync';

describe('Stage 1 Local Sync (AGB2 codes, JSON snapshots, deduplicated merge)', () => {
  it('round-trips UTF-8 Japanese text and kaomoji cleanly via AGB2 Sync Code', () => {
    const sample = createSampleState();
    sample.transactions[0]!.notes = '墨絵テスト (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧';

    const code = encodeSyncCode(sample);
    expect(code.startsWith(SYNC_CODE_PREFIX)).toBe(true);

    const decoded = decodeSyncCode(code);
    expect(decoded.version).toBe(2);
    expect(decoded.transactions.length).toBe(sample.transactions.length);
    expect(decoded.transactions[0]?.notes).toBe('墨絵テスト (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧');
    expect(decoded.netWorthAccounts.length).toBe(sample.netWorthAccounts.length);
    expect(decoded.dashboardLayout).toEqual(sample.dashboardLayout);
  });

  it('rejects malformed AGB2 tokens cleanly', () => {
    expect(() => decodeSyncCode('INVALID:123')).toThrow(/AGB2:/);
    expect(() => decodeSyncCode('AGB2:!!!notbase64!!!')).toThrow();
  });

  it('exports and restores JSON snapshots accurately', () => {
    const sample = createSampleState();
    const json = exportJsonSnapshot(sample);
    const restored = parseJsonSnapshot(json);
    expect(restored.transactions.length).toBe(sample.transactions.length);
    expect(restored.budgets).toEqual(sample.budgets);
  });

  it('merges two devices with deduplication by fingerprint and preserves unique entries', () => {
    const deviceA = createEmptyState();
    deviceA.transactions.push({
      id: 'tx_a1',
      date: '2026-12-01',
      type: 'expense',
      category: 'Groceries',
      description: "Trader Joe's",
      amount: 118.45,
      account: 'Card',
      notes: '',
      updatedAt: '2026-12-01T10:00:00.000Z',
    });

    const deviceB = createEmptyState();
    // Exact duplicate with a different generated ID
    deviceB.transactions.push(
      {
        id: 'tx_b_dup',
        date: '2026-12-01',
        type: 'expense',
        category: 'Groceries',
        description: "Trader Joe's",
        amount: 118.45,
        account: 'Card',
        notes: '',
        updatedAt: '2026-12-01T11:00:00.000Z',
      },
      {
        id: 'tx_b_new',
        date: '2026-12-02',
        type: 'expense',
        category: 'Dining',
        description: 'Ramen',
        amount: 24.5,
        account: 'Card',
        notes: '',
        updatedAt: '2026-12-02T12:00:00.000Z',
      }
    );

    const { merged, addedTransactions, skippedDuplicates } = mergeAppStates(deviceA, deviceB);
    expect(addedTransactions).toBe(1);
    expect(skippedDuplicates).toBe(1);
    expect(merged.transactions).toHaveLength(2);
  });
});
