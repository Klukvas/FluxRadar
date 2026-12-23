// What every SpendLedger must do, as a test suite any ledger can run.
//
// The guard (spend-guard-provider.ts) trusts its ledger with the money: it
// reserves before a call and settles after it, and it never decides whether a
// reservation fits. A ledger that is wrong about any rule below is wrong about
// real money, so the rules are written once and run against every
// implementation: the in-memory reference here, and the database ledger of the
// budgets package.
//
// Not part of the package build (tsconfig.build excludes src/testing).

import { describe, expect, it } from 'vitest';

import {
  SpendLimitReachedError,
  type SpendLedger,
  type SpendReservationRequest,
  type SpendScope,
} from '../spend-guard-provider.js';

export interface SpendLedgerHarness {
  /** A fresh ledger whose one budget for {@link SpendLedgerHarness.scope} is `capMicroUsd`. */
  create(capMicroUsd: number): Promise<SpendLedger> | SpendLedger;
  /** What the ledger has committed (reserved or settled) against that budget. */
  committed(ledger: SpendLedger): Promise<number> | number;
  readonly scope: SpendScope;
}

export function runSpendLedgerContract(name: string, harness: SpendLedgerHarness): void {
  const request = (amountMicroUsd: number): SpendReservationRequest => ({
    amountMicroUsd,
    scope: harness.scope,
    label: 'contract',
  });

  describe(`SpendLedger contract: ${name}`, () => {
    it('reserves within the budget and counts it as committed', async () => {
      const ledger = await harness.create(10_000);
      const reservation = await ledger.reserve(request(4_000));
      expect(reservation.amountMicroUsd).toBe(4_000);
      expect(await harness.committed(ledger)).toBe(4_000);
    });

    it('refuses a reservation that does not fit, and commits nothing for it', async () => {
      const ledger = await harness.create(10_000);
      await ledger.reserve(request(7_000));
      await expect(ledger.reserve(request(3_001))).rejects.toBeInstanceOf(SpendLimitReachedError);
      expect(await harness.committed(ledger)).toBe(7_000);
      await ledger.reserve(request(3_000));
      expect(await harness.committed(ledger)).toBe(10_000);
    });

    it('never lets concurrent reservations exceed the budget', async () => {
      const ledger = await harness.create(10_000);
      const outcomes = await Promise.allSettled(
        Array.from({ length: 25 }, () => ledger.reserve(request(1_000))),
      );
      const granted = outcomes.filter((outcome) => outcome.status === 'fulfilled');
      expect(granted).toHaveLength(10);
      for (const outcome of outcomes) {
        if (outcome.status === 'rejected') {
          expect(outcome.reason).toBeInstanceOf(SpendLimitReachedError);
        }
      }
      expect(await harness.committed(ledger)).toBe(10_000);
    });

    it('settles to the actual cost and frees the difference', async () => {
      const ledger = await harness.create(10_000);
      const reservation = await ledger.reserve(request(6_000));
      const settlement = await ledger.settle(reservation, 2_500);
      expect(settlement.boundViolation).toBe(false);
      expect(await harness.committed(ledger)).toBe(2_500);
    });

    it('gives a released reservation back', async () => {
      const ledger = await harness.create(10_000);
      const reservation = await ledger.reserve(request(6_000));
      await ledger.release(reservation);
      expect(await harness.committed(ledger)).toBe(0);
    });

    it.each([
      ['a negative amount', -1],
      ['a fraction', 0.5],
      ['NaN', Number.NaN],
      ['an infinite amount', Number.POSITIVE_INFINITY],
      ['an unsafe integer', Number.MAX_SAFE_INTEGER + 1],
    ])('refuses to reserve %s and commits nothing', async (_label, amount) => {
      const ledger = await harness.create(10_000);
      await expect(ledger.reserve(request(amount))).rejects.toBeDefined();
      expect(await harness.committed(ledger)).toBe(0);
    });

    it.each([
      ['a negative amount', -1],
      ['a fraction', 1.5],
      ['NaN', Number.NaN],
      ['an infinite amount', Number.POSITIVE_INFINITY],
    ])('refuses to settle %s and leaves the commitment alone', async (_label, actual) => {
      const ledger = await harness.create(10_000);
      const reservation = await ledger.reserve(request(4_000));
      await expect(ledger.settle(reservation, actual)).rejects.toBeDefined();
      expect(await harness.committed(ledger)).toBe(4_000);
    });

    it('never commits a negative amount', async () => {
      const ledger = await harness.create(10_000);
      const reservation = await ledger.reserve(request(4_000));
      await ledger.settle(reservation, 0);
      expect(await harness.committed(ledger)).toBe(0);
    });

    it('reports a bound violation, books the actual cost and refuses every later reservation', async () => {
      const ledger = await harness.create(100_000);
      const reservation = await ledger.reserve(request(4_000));
      const settlement = await ledger.settle(reservation, 5_000);
      expect(settlement.boundViolation).toBe(true);
      expect(await harness.committed(ledger)).toBe(5_000);
      // Plenty of budget is left: the refusal is the violation, not the cap.
      await expect(ledger.reserve(request(1_000))).rejects.toBeInstanceOf(SpendLimitReachedError);
      expect(await harness.committed(ledger)).toBe(5_000);
    });
  });
}
