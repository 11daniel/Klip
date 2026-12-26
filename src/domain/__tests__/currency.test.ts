import { describe, expect, it } from 'vitest';
import { convertAmount, formatCurrency } from '../currency';

describe('currency', () => {
  it('formats PHP, USD, and JPY currencies accurately', () => {
    expect(formatCurrency(1234.5, 'PHP')).toBe('₱1,234.50');
    expect(formatCurrency(-42.1, 'USD')).toBe('-$42.10');
    expect(formatCurrency(5000, 'JPY')).toBe('¥5,000');
  });

  it('converts foreign amounts using exchange rate', () => {
    expect(convertAmount(20, 58.125)).toBe(1162.5);
    expect(convertAmount(100, -1)).toBe(0);
  });
});
