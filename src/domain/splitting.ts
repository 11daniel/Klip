import { roundMoney } from './currency';

export interface SplitAllocation {
  userId: string;
  amount: number;
  percentage: number | null;
  assignedLineItemIds: string[];
}

export interface ItemizedInputItem {
  id: string;
  lineTotal: number;
  assignedUserIds: string[];
}

/**
 * Splits a total equally across participantIds with deterministic centavo remainder
 * distribution so the sum of allocations ALWAYS equals total exactly.
 */
export function calculateEqualSplit(
  total: number,
  participantIds: string[]
): SplitAllocation[] {
  if (participantIds.length === 0) return [];
  const totalCents = Math.round(total * 100);
  const count = participantIds.length;
  const baseCents = Math.floor(totalCents / count);
  const remainder = totalCents - baseCents * count;
  const pct = roundMoney(100 / count, 3);

  return participantIds.map((userId, idx) => ({
    userId,
    amount: (baseCents + (idx < remainder ? 1 : 0)) / 100,
    percentage: pct,
    assignedLineItemIds: [],
  }));
}

/**
 * Validates and normalizes exact split amounts. Throws if sum deviates by > 0.01.
 */
export function calculateExactSplit(
  total: number,
  entries: Array<{ userId: string; amount: number }>
): SplitAllocation[] {
  const sum = roundMoney(entries.reduce((acc, e) => acc + e.amount, 0));
  if (Math.abs(sum - roundMoney(total)) > 0.01) {
    throw new Error(
      `Exact split total (${sum.toFixed(2)}) must equal expense total (${roundMoney(total).toFixed(2)}).`
    );
  }
  return entries.map((e) => ({
    userId: e.userId,
    amount: roundMoney(e.amount),
    percentage: total > 0 ? roundMoney((e.amount / total) * 100, 3) : 0,
    assignedLineItemIds: [],
  }));
}

/**
 * Splits a total by explicit percentages (must sum to 100% ±0.05%).
 * Adjusts the largest share by any 1-cent rounding residual.
 */
export function calculatePercentageSplit(
  total: number,
  entries: Array<{ userId: string; percentage: number }>
): SplitAllocation[] {
  const pctSum = roundMoney(entries.reduce((acc, e) => acc + e.percentage, 0), 3);
  if (Math.abs(pctSum - 100) > 0.05) {
    throw new Error(`Percentages must sum to 100% (currently ${pctSum.toFixed(2)}%).`);
  }

  const raw = entries.map((e) => ({
    userId: e.userId,
    amount: roundMoney((total * e.percentage) / 100),
    percentage: e.percentage,
    assignedLineItemIds: [] as string[],
  }));

  const currentSum = roundMoney(raw.reduce((acc, r) => acc + r.amount, 0));
  const diff = roundMoney(roundMoney(total) - currentSum);
  if (diff !== 0 && raw.length > 0) {
    raw[0].amount = roundMoney(raw[0].amount + diff);
  }
  return raw;
}

/**
 * Splits an expense per scanned line item.
 * Each line item is divided equally among its assignedUserIds; tax, tip, and discounts
 * (i.e. `total - sum(lineItems)`) are distributed proportionally to each member's subtotal share.
 */
export function calculateItemizedSplit(
  total: number,
  items: ItemizedInputItem[],
  fallbackParticipantIds: string[]
): SplitAllocation[] {
  const memberSubtotals = new Map<string, number>();
  const memberItemIds = new Map<string, string[]>();

  for (const item of items) {
    const assignees =
      item.assignedUserIds.length > 0 ? item.assignedUserIds : fallbackParticipantIds;
    if (assignees.length === 0) continue;

    const share = item.lineTotal / assignees.length;
    for (const uid of assignees) {
      memberSubtotals.set(uid, (memberSubtotals.get(uid) ?? 0) + share);
      const list = memberItemIds.get(uid) ?? [];
      list.push(item.id);
      memberItemIds.set(uid, list);
    }
  }

  const participants = Array.from(memberSubtotals.keys());
  if (participants.length === 0) {
    return calculateEqualSplit(total, fallbackParticipantIds);
  }

  const subtotalSum = Array.from(memberSubtotals.values()).reduce((a, b) => a + b, 0);
  if (subtotalSum <= 0) {
    return calculateEqualSplit(total, participants);
  }

  const extras = total - subtotalSum; // tax + tip - discount
  const allocations: SplitAllocation[] = participants.map((uid) => {
    const sub = memberSubtotals.get(uid) ?? 0;
    const ratio = sub / subtotalSum;
    const finalAmt = roundMoney(sub + extras * ratio);
    return {
      userId: uid,
      amount: finalAmt,
      percentage: total > 0 ? roundMoney((finalAmt / total) * 100, 3) : 0,
      assignedLineItemIds: memberItemIds.get(uid) ?? [],
    };
  });

  // Reconcile any 1-cent rounding drift on the first participant
  const allocatedSum = roundMoney(allocations.reduce((acc, a) => acc + a.amount, 0));
  const diff = roundMoney(roundMoney(total) - allocatedSum);
  if (diff !== 0 && allocations.length > 0) {
    allocations[0].amount = roundMoney(allocations[0].amount + diff);
  }

  return allocations;
}

export interface HouseholdExpenseLedgerItem {
  paidByUserId: string;
  convertedTotal: number;
  splits: Array<{ userId: string; owedAmountWorkspace: number }>;
}

export interface HouseholdSettlementLedgerItem {
  fromUserId: string;
  toUserId: string;
  amount: number;
}

export interface DebtTransfer {
  fromUserId: string;
  toUserId: string;
  amount: number;
}

/**
 * Computes net balance per member in workspace currency:
 *   positive (+) => member is owed money
 *   negative (-) => member owes money
 */
export function computeHouseholdBalances(
  expenses: HouseholdExpenseLedgerItem[],
  settlements: HouseholdSettlementLedgerItem[]
): Record<string, number> {
  const balances: Record<string, number> = {};

  for (const exp of expenses) {
    if (exp.splits.length === 0) continue;
    balances[exp.paidByUserId] = (balances[exp.paidByUserId] ?? 0) + exp.convertedTotal;
    for (const s of exp.splits) {
      balances[s.userId] = (balances[s.userId] ?? 0) - s.owedAmountWorkspace;
    }
  }

  // Recording a settlement from A -> B reduces A's debt (+amount for A) and reduces B's credit (-amount for B)
  for (const st of settlements) {
    balances[st.fromUserId] = (balances[st.fromUserId] ?? 0) + st.amount;
    balances[st.toUserId] = (balances[st.toUserId] ?? 0) - st.amount;
  }

  for (const uid of Object.keys(balances)) {
    balances[uid] = roundMoney(balances[uid]);
    if (Math.abs(balances[uid]) < 0.01) {
      balances[uid] = 0;
    }
  }

  return balances;
}

/**
 * Greedy debt-simplification producing minimal "who owes whom" transfers.
 */
export function simplifyDebts(balances: Record<string, number>): DebtTransfer[] {
  const debtors: Array<{ userId: string; amount: number }> = [];
  const creditors: Array<{ userId: string; amount: number }> = [];

  for (const [userId, bal] of Object.entries(balances)) {
    if (bal < -0.009) debtors.push({ userId, amount: roundMoney(-bal) });
    else if (bal > 0.009) creditors.push({ userId, amount: roundMoney(bal) });
  }

  debtors.sort((a, b) => b.amount - a.amount);
  creditors.sort((a, b) => b.amount - a.amount);

  const transfers: DebtTransfer[] = [];
  let i = 0;
  let j = 0;

  while (i < debtors.length && j < creditors.length) {
    const d = debtors[i];
    const c = creditors[j];
    const pay = roundMoney(Math.min(d.amount, c.amount));
    if (pay > 0) {
      transfers.push({
        fromUserId: d.userId,
        toUserId: c.userId,
        amount: pay,
      });
    }
    d.amount = roundMoney(d.amount - pay);
    c.amount = roundMoney(c.amount - pay);
    if (d.amount < 0.01) i++;
    if (c.amount < 0.01) j++;
  }

  return transfers;
}
