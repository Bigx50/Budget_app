import { describe, expect, it } from 'vitest';
import {
  extractMerchantKeyword,
  matchKeywordCategory,
  shouldAutoCategorize,
} from '../src/utils/keywords';

describe('adaptive keyword matching & merchant extraction', () => {
  it('matches longest keyword first for specificity and respects word boundaries', () => {
    const rules = {
      uber: 'Transportation',
      'uber eats': 'Dining',
      market: 'Shopping',
      'whole foods market': 'Groceries',
      rent: 'Housing',
      shell: 'Transportation',
    };
    expect(matchKeywordCategory('UBER EATS ORDER #882', rules)).toBe('Dining');
    expect(matchKeywordCategory('UBER TRIP AIRPORT', rules)).toBe('Transportation');
    expect(matchKeywordCategory('Whole Foods Market Downtown', rules)).toBe('Groceries');
    // Word-boundary protection: "rent" must NOT match "parent" or "current", "shell" != "michelle"
    expect(matchKeywordCategory('ZELLE FROM PARENT', rules)).toBeNull();
    expect(matchKeywordCategory('CURRENT INTEREST PAYMENT', rules)).toBeNull();
    expect(matchKeywordCategory('VENMO FROM MICHELLE', rules)).toBeNull();
    expect(matchKeywordCategory('CEDAR APARTMENT RENT', rules)).toBe('Housing');
  });

  it('extracts clean reusable merchant tokens by stripping processor prefixes, store IDs, and alphanumeric refs', () => {
    expect(extractMerchantKeyword("SQ *TRADER JOE'S #142")).toBe("trader joe's");
    expect(extractMerchantKeyword('TST* BLUE BOTTLE COFFEE 00421')).toBe('blue bottle coffee');
    expect(extractMerchantKeyword('POS PURCHASE 12/04 STARBUCKS #9912')).toBe('starbucks');
    expect(extractMerchantKeyword('AMZN MKTP US*2X9K1L')).toBe('amzn mktp');
  });

  it('identifies blank, Other, and Uncategorized labels as eligible for auto-categorization', () => {
    expect(shouldAutoCategorize('')).toBe(true);
    expect(shouldAutoCategorize('Other')).toBe(true);
    expect(shouldAutoCategorize('Uncategorized')).toBe(true);
    expect(shouldAutoCategorize('Groceries')).toBe(false);
  });
});
