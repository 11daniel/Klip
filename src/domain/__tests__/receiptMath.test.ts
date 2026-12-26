import { describe, expect, it } from 'vitest';
import {
  calculateLineTotal,
  daysUntilExpiry,
  findPotentialDuplicates,
  reconcileReceiptTotals,
} from '../receiptMath';

describe('receiptMath', () => {
  it('calculates line total accurately with discount', () => {
    expect(calculateLineTotal(2, 125.5, 10)).toBe(241);
    expect(calculateLineTotal(1, 50, 100)).toBe(0);
  });

  it('passes reconciliation when line items and header math match', () => {
    const res = reconcileReceiptTotals({
      subtotal: 500,
      tax: 60,
      tip: 40,
      discount: 50,
      total: 550,
      lineItems: [
        { quantity: 2, unit_price: 150, discount: 0, line_total: 300 },
        { quantity: 1, unit_price: 200, discount: 0, line_total: 200 },
      ],
    });
    expect(res.mathMismatch).toBe(false);
    expect(res.warnings).toHaveLength(0);
  });

  it('flags math mismatch when line items do not equal subtotal or total is off', () => {
    const res = reconcileReceiptTotals({
      subtotal: 500,
      tax: 60,
      tip: 0,
      discount: 0,
      total: 600,
      lineItems: [
        { quantity: 1, unit_price: 450, discount: 0, line_total: 450 },
      ],
    });
    expect(res.mathMismatch).toBe(true);
    expect(res.lineItemsMatchSubtotal).toBe(false);
    expect(res.headerMatchesTotal).toBe(false);
    expect(res.warnings.length).toBe(2);
  });

  it('detects potential duplicate receipts within 1 day and matching merchant/amount', () => {
    const matches = findPotentialDuplicates(
      {
        merchant_name: 'SM Supermarket',
        transaction_date: '2026-12-25',
        original_total: 1450.25,
        original_currency: 'PHP',
      },
      [
        {
          id: 'exp-1',
          merchant_name: 'SM Supermarket Makati',
          transaction_date: '2026-12-24',
          original_total: 1450.25,
          original_currency: 'PHP',
        },
        {
          id: 'exp-2',
          merchant_name: 'SM Supermarket',
          transaction_date: '2026-12-10',
          original_total: 1450.25,
          original_currency: 'PHP',
        },
      ]
    );
    expect(matches.map((m) => m.id)).toEqual(['exp-1']);
  });

  it('computes days until 30-day image expiry accurately', () => {
    const now = new Date('2026-12-01T00:00:00Z');
    expect(daysUntilExpiry('2026-12-31T00:00:00Z', now)).toBe(30);
    expect(daysUntilExpiry('2026-11-30T00:00:00Z', now)).toBe(0);
  });
});
