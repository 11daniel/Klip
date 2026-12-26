import { roundMoney } from './currency';

export interface ReceiptMathInput {
  subtotal: number;
  tax: number;
  tip: number;
  discount: number;
  total: number;
  lineItems: Array<{
    quantity: number;
    unit_price: number;
    discount: number;
    line_total: number;
  }>;
}

export interface ReceiptReconciliation {
  lineItemsSum: number;
  computedTotal: number;
  lineItemsMatchSubtotal: boolean;
  headerMatchesTotal: boolean;
  mathMismatch: boolean;
  warnings: string[];
}

export function calculateLineTotal(
  quantity: number,
  unitPrice: number,
  discount = 0
): number {
  return roundMoney(Math.max(0, quantity * unitPrice - discount));
}

export function reconcileReceiptTotals(
  input: ReceiptMathInput,
  tolerance = 0.02
): ReceiptReconciliation {
  const warnings: string[] = [];
  const lineItemsSum = roundMoney(
    input.lineItems.reduce((sum, item) => sum + Number(item.line_total || 0), 0)
  );

  const expectedSubtotal = roundMoney(input.subtotal > 0 ? input.subtotal : input.total);
  const lineItemsMatchSubtotal =
    input.lineItems.length === 0 || Math.abs(lineItemsSum - expectedSubtotal) <= tolerance;

  if (!lineItemsMatchSubtotal) {
    warnings.push(
      `Line items total (${lineItemsSum.toFixed(2)}) differs from subtotal (${expectedSubtotal.toFixed(2)}).`
    );
  }

  const computedTotal = roundMoney(
    Number(input.subtotal || 0) +
      Number(input.tax || 0) +
      Number(input.tip || 0) -
      Number(input.discount || 0)
  );
  const headerMatchesTotal =
    input.subtotal <= 0 || Math.abs(computedTotal - roundMoney(input.total)) <= tolerance;

  if (!headerMatchesTotal) {
    warnings.push(
      `Subtotal + tax + tip - discount (${computedTotal.toFixed(2)}) differs from grand total (${roundMoney(input.total).toFixed(2)}).`
    );
  }

  return {
    lineItemsSum,
    computedTotal,
    lineItemsMatchSubtotal,
    headerMatchesTotal,
    mathMismatch: !lineItemsMatchSubtotal || !headerMatchesTotal,
    warnings,
  };
}

export interface DuplicateCandidate {
  id: string;
  merchant_name: string;
  transaction_date: string;
  original_total: number;
  original_currency: string;
}

export function findPotentialDuplicates(
  target: {
    merchant_name: string;
    transaction_date: string;
    original_total: number;
    original_currency: string;
  },
  existing: DuplicateCandidate[],
  dayWindow = 1,
  amountTolerance = 0.01
): DuplicateCandidate[] {
  const normTarget = target.merchant_name.trim().toLowerCase();
  const targetTime = new Date(`${target.transaction_date}T00:00:00Z`).getTime();

  return existing.filter((item) => {
    if (item.original_currency.toUpperCase() !== target.original_currency.toUpperCase()) {
      return false;
    }
    if (Math.abs(item.original_total - target.original_total) > amountTolerance) {
      return false;
    }
    const itemTime = new Date(`${item.transaction_date}T00:00:00Z`).getTime();
    const diffDays = Math.abs(itemTime - targetTime) / 86400000;
    if (diffDays > dayWindow) {
      return false;
    }
    const normExisting = item.merchant_name.trim().toLowerCase();
    return (
      normExisting === normTarget ||
      (normTarget.length >= 3 && normExisting.includes(normTarget)) ||
      (normExisting.length >= 3 && normTarget.includes(normExisting))
    );
  });
}

export function daysUntilExpiry(expiresAtIso: string, now = new Date()): number {
  const diffMs = new Date(expiresAtIso).getTime() - now.getTime();
  return Math.max(0, Math.ceil(diffMs / 86400000));
}
