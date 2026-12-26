import { describe, expect, it } from 'vitest';
import {
  calculateEqualSplit,
  calculateExactSplit,
  calculateItemizedSplit,
  calculatePercentageSplit,
  computeHouseholdBalances,
  simplifyDebts,
} from '../splitting';

describe('splitting engine', () => {
  it('splits equally with exact centavo remainder distribution', () => {
    const res = calculateEqualSplit(100, ['u1', 'u2', 'u3']);
    expect(res.map((r) => r.amount)).toEqual([33.34, 33.33, 33.33]);
    expect(res.reduce((s, r) => s + r.amount, 0)).toBeCloseTo(100, 2);
  });

  it('validates exact splits', () => {
    const res = calculateExactSplit(250, [
      { userId: 'u1', amount: 150 },
      { userId: 'u2', amount: 100 },
    ]);
    expect(res[0].percentage).toBe(60);
    expect(() =>
      calculateExactSplit(250, [
        { userId: 'u1', amount: 100 },
        { userId: 'u2', amount: 100 },
      ])
    ).toThrow();
  });

  it('calculates percentage splits summing to total', () => {
    const res = calculatePercentageSplit(100, [
      { userId: 'u1', percentage: 33.333 },
      { userId: 'u2', percentage: 33.333 },
      { userId: 'u3', percentage: 33.334 },
    ]);
    expect(res.reduce((s, r) => s + r.amount, 0)).toBeCloseTo(100, 2);
  });

  it('splits per line item and distributes tax/tip proportionally', () => {
    // Subtotal 300 (u1: 100, u2: 200) + 30 tax/tip => total 330 => u1: 110, u2: 220
    const res = calculateItemizedSplit(
      330,
      [
        { id: 'i1', lineTotal: 100, assignedUserIds: ['u1'] },
        { id: 'i2', lineTotal: 200, assignedUserIds: ['u2'] },
      ],
      ['u1', 'u2']
    );
    const byUser = Object.fromEntries(res.map((r) => [r.userId, r.amount]));
    expect(byUser.u1).toBe(110);
    expect(byUser.u2).toBe(220);
  });

  it('computes net household balances and simplifies who-owes-whom transfers with settlements', () => {
    const balances = computeHouseholdBalances(
      [
        {
          paidByUserId: 'alice',
          convertedTotal: 300,
          splits: [
            { userId: 'alice', owedAmountWorkspace: 100 },
            { userId: 'bob', owedAmountWorkspace: 100 },
            { userId: 'carol', owedAmountWorkspace: 100 },
          ],
        },
        {
          paidByUserId: 'bob',
          convertedTotal: 60,
          splits: [
            { userId: 'alice', owedAmountWorkspace: 30 },
            { userId: 'bob', owedAmountWorkspace: 30 },
          ],
        },
      ],
      [{ fromUserId: 'carol', toUserId: 'alice', amount: 50 }]
    );

    // alice: +300 -100 -30 -50 = +120
    // bob: -100 +60 -30 = -70
    // carol: -100 +50 = -50
    expect(balances.alice).toBe(120);
    expect(balances.bob).toBe(-70);
    expect(balances.carol).toBe(-50);

    const transfers = simplifyDebts(balances);
    expect(transfers).toEqual([
      { fromUserId: 'bob', toUserId: 'alice', amount: 70 },
      { fromUserId: 'carol', toUserId: 'alice', amount: 50 },
    ]);
  });
});
