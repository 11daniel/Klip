import { Expense } from '@/types/database';

function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildExpensesCsv(expenses: Expense[], includeLineItems = true): string {
  const headers = includeLineItems
    ? [
        'Expense ID',
        'Date',
        'Merchant',
        'Category',
        'Original Currency',
        'Original Total',
        'Exchange Rate',
        'Workspace Currency',
        'Converted Total',
        'Payment Method',
        'Split Type',
        'Receipt Image Status',
        'Notes',
        'Line Item Description',
        'Line Item Qty',
        'Line Item Unit Price',
        'Line Item Total',
      ]
    : [
        'Expense ID',
        'Date',
        'Merchant',
        'Category',
        'Original Currency',
        'Original Total',
        'Exchange Rate',
        'Workspace Currency',
        'Converted Total',
        'Payment Method',
        'Split Type',
        'Receipt Image Status',
        'Notes',
      ];

  const rows: string[] = [headers.map(escapeCsvCell).join(',')];

  for (const exp of expenses) {
    const imgStatus =
      exp.receipt_images && exp.receipt_images.length > 0
        ? exp.receipt_images[0].status
        : 'none';

    const baseCols = [
      exp.id,
      exp.transaction_date,
      exp.merchant_name,
      exp.category?.name ?? 'Uncategorized',
      exp.original_currency,
      exp.original_total.toFixed(2),
      exp.exchange_rate.toFixed(4),
      exp.workspace_currency,
      exp.converted_total.toFixed(2),
      exp.payment_method ?? '',
      exp.split_type,
      imgStatus,
      exp.notes ?? '',
    ];

    if (includeLineItems && exp.line_items && exp.line_items.length > 0) {
      for (const item of exp.line_items) {
        rows.push(
          [
            ...baseCols,
            item.description,
            item.quantity,
            item.unit_price.toFixed(2),
            item.line_total.toFixed(2),
          ]
            .map(escapeCsvCell)
            .join(',')
        );
      }
    } else if (includeLineItems) {
      rows.push([...baseCols, '', '', '', ''].map(escapeCsvCell).join(','));
    } else {
      rows.push(baseCols.map(escapeCsvCell).join(','));
    }
  }

  return rows.join('\r\n');
}
