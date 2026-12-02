import { describe, expect, it } from 'vitest';
import {
  extractMerchantKeyword,
  matchKeywordCategory,
  shouldAutoCategorize,
} from '../src/utils/keywords';

describe('adaptive keyword matching & merchant extraction', () => {
  it('matches longest keyword first for specificity', () => {
    const rules = {
      uber: 'Transportation',
      'uber eats': 'Dining',
      market: 'Shopping',
      'whole foods market': 'Groceries',
    };
    expect(matchKeywordCategory('UBER EATS ORDER #882', rules)).toBe('Dining');
    expect(matchKeywordCategory('UBER TRIP AIRPORT', rules)).toBe('Transportation');
    expect(matchKeywordCategory('Whole Foods Market Downtown', rules)).toBe('Groceries');
  });

  it('extracts clean reusable merchant tokens by stripping processor prefixes and store IDs', () => {
    expect(extractMerchantKeyword("SQ *TRADER JOE'S #142")).toBe("trader joe's");
    expect(extractMerchantKeyword('TST* BLUE BOTTLE COFFEE 00421')).toBe('blue bottle coffee');
    expect(extractMerchantKeyword('POS PURCHASE 12/04 STARBUCKS #9912')).toBe('starbucks');
  });

  it('identifies blank, Other, and Uncategorized labels as eligible for auto-categorization', () => {
    expect(shouldAutoCategorize('')).toBe(true);
    expect(shouldAutoCategorize('Other')).toBe(true);
    expect(shouldAutoCategorize('Uncategorized')).toBe(true);
    expect(shouldAutoCategorize('Groceries')).toBe(false);
  });
});
