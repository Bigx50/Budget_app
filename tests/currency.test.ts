import { describe, expect, it } from 'vitest';
import {
  formatCurrency,
  formatInputAmount,
  formatPercent,
  parseCurrencyString,
  roundMoney,
  sumMoney,
} from '../src/utils/currency';

describe('currency utilities — strict 2-decimal precision', () => {
  it('avoids IEEE-754 floating-point drift via integer cents', () => {
    expect(sumMoney([0.1, 0.2])).toBe(0.3);
    expect(roundMoney(19.995)).toBe(20);
    expect(sumMoney([118.45, 14.75, 54.2, 92.6])).toBe(280);
  });

  it('formats all monetary displays strictly to 2 decimal places', () => {
    expect(formatCurrency(0)).toBe('$0.00');
    expect(formatCurrency(-0)).toBe('$0.00');
    expect(formatCurrency(42)).toBe('$42.00');
    expect(formatCurrency(1234.5)).toBe('$1,234.50');
    expect(formatCurrency(-89.1)).toBe('-$89.10');
    expect(formatCurrency(250, { signed: true })).toBe('+$250.00');
    expect(formatCurrency(-250, { signed: true })).toBe('-$250.00');
  });

  it('formats numeric inputs strictly to 0.00 on blur', () => {
    expect(formatInputAmount(50)).toBe('50.00');
    expect(formatInputAmount('123.4')).toBe('123.40');
    expect(formatInputAmount('$1,250.5')).toBe('1250.50');
    expect(formatInputAmount('')).toBe('0.00');
  });

  it('parses currency symbols, commas, accounting parentheses, and signs', () => {
    expect(parseCurrencyString('$1,234.56')).toBe(1234.56);
    expect(parseCurrencyString('($42.10)')).toBe(-42.1);
    expect(parseCurrencyString('-19.5')).toBe(-19.5);
    expect(parseCurrencyString('+$300')).toBe(300);
    expect(parseCurrencyString('120.50-')).toBe(-120.5);
    expect(parseCurrencyString('not-a-number')).toBeNull();
    expect(parseCurrencyString('')).toBeNull();
  });

  it('formats percentages safely including null', () => {
    expect(formatPercent(24.56)).toBe('24.6%');
    expect(formatPercent(0)).toBe('0.0%');
    expect(formatPercent(null)).toBe('—');
  });
});
