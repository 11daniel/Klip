export interface ExtractedLineItem {
  description: string;
  quantity: number;
  unit_price: number;
  discount: number;
  line_total: number;
  confidence: number;
}

export interface ExtractedReceipt {
  merchant_name: string;
  transaction_date: string; // YYYY-MM-DD
  currency: string; // ISO-4217 e.g. PHP, USD
  subtotal: number;
  tax: number;
  tip: number;
  discount: number;
  total: number;
  payment_method: string | null;
  suggested_category: string;
  overall_confidence: number;
  field_confidences: {
    merchant_name: number;
    transaction_date: number;
    total: number;
    currency: number;
  };
  line_items: ExtractedLineItem[];
}

export interface ValidationResult {
  math_mismatch: boolean;
  low_confidence_fields: string[];
  warnings: string[];
}

export const RECEIPT_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: [
    'merchant_name',
    'transaction_date',
    'currency',
    'subtotal',
    'tax',
    'tip',
    'discount',
    'total',
    'suggested_category',
    'overall_confidence',
    'field_confidences',
    'line_items',
  ],
  properties: {
    merchant_name: { type: 'STRING' },
    transaction_date: {
      type: 'STRING',
      description: 'Transaction date in YYYY-MM-DD format',
    },
    currency: {
      type: 'STRING',
      description: '3-letter ISO-4217 currency code such as PHP, USD, EUR, JPY',
    },
    subtotal: { type: 'NUMBER' },
    tax: { type: 'NUMBER' },
    tip: { type: 'NUMBER' },
    discount: { type: 'NUMBER' },
    total: { type: 'NUMBER' },
    payment_method: { type: 'STRING', nullable: true },
    suggested_category: {
      type: 'STRING',
      description:
        'One of: Groceries, Dining & Coffee, Transport & Fuel, Utilities & Bills, Rent & Housing, Shopping, Health & Pharmacy, Entertainment, Travel, Subscriptions, Personal Care, Other',
    },
    overall_confidence: { type: 'NUMBER' },
    field_confidences: {
      type: 'OBJECT',
      required: ['merchant_name', 'transaction_date', 'total', 'currency'],
      properties: {
        merchant_name: { type: 'NUMBER' },
        transaction_date: { type: 'NUMBER' },
        total: { type: 'NUMBER' },
        currency: { type: 'NUMBER' },
      },
    },
    line_items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: [
          'description',
          'quantity',
          'unit_price',
          'discount',
          'line_total',
          'confidence',
        ],
        properties: {
          description: { type: 'STRING' },
          quantity: { type: 'NUMBER' },
          unit_price: { type: 'NUMBER' },
          discount: { type: 'NUMBER' },
          line_total: { type: 'NUMBER' },
          confidence: { type: 'NUMBER' },
        },
      },
    },
  },
};

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

export function validateExtractedReceipt(
  receipt: ExtractedReceipt,
  tolerance = 0.02,
  confidenceThreshold = 0.8
): ValidationResult {
  const warnings: string[] = [];
  const low_confidence_fields: string[] = [];
  let math_mismatch = false;

  if (receipt.line_items.length > 0) {
    const lineSum = round2(
      receipt.line_items.reduce((acc, item) => acc + Number(item.line_total || 0), 0)
    );
    const expectedSubtotal = round2(receipt.subtotal || receipt.total);
    if (Math.abs(lineSum - expectedSubtotal) > tolerance) {
      math_mismatch = true;
      warnings.push(
        `Line items sum (${lineSum.toFixed(2)}) does not match subtotal (${expectedSubtotal.toFixed(2)}).`
      );
    }
  }

  const computedTotal = round2(
    Number(receipt.subtotal || 0) +
      Number(receipt.tax || 0) +
      Number(receipt.tip || 0) -
      Number(receipt.discount || 0)
  );
  if (
    Number(receipt.subtotal || 0) > 0 &&
    Math.abs(computedTotal - round2(receipt.total)) > tolerance
  ) {
    math_mismatch = true;
    warnings.push(
      `Subtotal + tax + tip - discount (${computedTotal.toFixed(2)}) does not equal total (${round2(receipt.total).toFixed(2)}).`
    );
  }

  const fc = receipt.field_confidences;
  if (fc.merchant_name < confidenceThreshold) low_confidence_fields.push('merchant_name');
  if (fc.transaction_date < confidenceThreshold) low_confidence_fields.push('transaction_date');
  if (fc.total < confidenceThreshold) low_confidence_fields.push('total');
  if (fc.currency < confidenceThreshold) low_confidence_fields.push('currency');

  receipt.line_items.forEach((item, idx) => {
    if (item.confidence < confidenceThreshold) {
      low_confidence_fields.push(`line_items[${idx}]`);
    }
  });

  if (low_confidence_fields.length > 0) {
    warnings.push(
      `Please double-check low-confidence fields: ${low_confidence_fields.join(', ')}.`
    );
  }

  return { math_mismatch, low_confidence_fields, warnings };
}
