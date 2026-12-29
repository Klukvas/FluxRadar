// The reference implementation of the SpendLedger contract, kept in memory.
//
// It is what the contract (spend-ledger-contract.ts) is first run against, and
// what tests of the guard use when they need a ledger that really blocks. The
// database ledger of the budgets package must pass the same contract.

import {
  SpendLimitReachedError,
  type SpendLedger,
  type SpendReservation,
  type SpendReservationRequest,
  type SpendSettlement,
} from '../spend-guard-provider.js';

export class InMemorySpendLedger implements SpendLedger {
  private committed = 0;
  private blocked = false;
  private sequence = 0;

  constructor(readonly capMicroUsd: number) {}

  get committedMicroUsd(): number {
    return this.committed;
  }

  async reserve(request: SpendReservationRequest): Promise<SpendReservation> {
    if (!Number.isSafeInteger(request.amountMicroUsd) || request.amountMicroUsd < 0) {
      throw new RangeError('a reservation is a non-negative whole number of micro-USD');
    }
    if (this.blocked) throw new SpendLimitReachedError('blocked', 'a bound was violated');
    if (this.committed + request.amountMicroUsd > this.capMicroUsd) {
      throw new SpendLimitReachedError('budget', 'the reservation does not fit');
    }
    this.committed += request.amountMicroUsd;
    this.sequence += 1;
    return {
      id: `reservation-${this.sequence}`,
      amountMicroUsd: request.amountMicroUsd,
      scope: request.scope,
    };
  }

  async settle(reservation: SpendReservation, actualMicroUsd: number): Promise<SpendSettlement> {
    if (!Number.isSafeInteger(actualMicroUsd) || actualMicroUsd < 0) {
      throw new RangeError('a settlement is a non-negative whole number of micro-USD');
    }
    this.committed += actualMicroUsd - reservation.amountMicroUsd;
    const boundViolation = actualMicroUsd > reservation.amountMicroUsd;
    if (boundViolation) this.blocked = true;
    return { boundViolation };
  }

  async release(reservation: SpendReservation): Promise<void> {
    this.committed -= reservation.amountMicroUsd;
  }
}
