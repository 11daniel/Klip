import { describe, expect, it } from 'vitest';
import { buildExpensesCsv } from '../csvExport';
import { Expense } from '@/types/database';

describe('csvExport', () => {
  it('escapes commas/quotes per RFC 4180 and expands line items', () => {
    const sample: Expense = {
      id: 'exp-1',
      user_id: 'u1',
      household_id: null,
      paid_by_user_id: 'u1',
      merchant_name: 'Cafe "Aroma", Inc.',
      transaction_date: '2026-12-25',
      original_currency: 'PHP',
      original_subtotal: 250,
      original_tax: 0,
      original_tip: 0,
      original_discount: 0,
      original_total: 250,
      exchange_rate: 1,
      workspace_currency: 'PHP',
      converted_total: 250,
      category_id: 'c1',
      payment_method: 'GCash',
      notes: 'Morning coffee',
      split_type: 'none',
      ai_confidence: 0.96,
      math_mismatch: false,
      recurring_rule_id: null,
      created_at: '2026-12-25T00:00:00Z',
      updated_at: '2026-12-25T00:00:00Z',
      category: {
        id: 'c1',
        user_id: null,
        household_id: null,
        name: 'Dining & Coffee',
        icon: 'utensils',
        color: '#f59e0b',
        is_system: true,
      },
      line_items: [
        {
          id: 'li-1',
          expense_id: 'exp-1',
          description: 'Iced Latte, Oat Milk',
          quantity: 1,
          unit_price: 250,
          discount: 0,
          line_total: 250,
          sort_order: 0,
        },
      ],
      receipt_images: [
        {
          id: 'img-1',
          expense_id: 'exp-1',
          uploaded_by: 'u1',
          household_id: null,
          storage_path: null,
          page_index: 0,
          status: 'expired',
          uploaded_at: '2026-11-01T00:00:00Z',
          expires_at: '2026-12-01T00:00:00Z',
          image_deleted_at: '2026-12-01T02:00:00Z',
        },
      ],
    };

    const csv = buildExpensesCsv([sample], true);
    const lines = csv.split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('"Cafe ""Aroma"", Inc."');
    expect(lines[1]).toContain('"Iced Latte, Oat Milk"');
    expect(lines[1]).toContain(',expired,');
  });
});
