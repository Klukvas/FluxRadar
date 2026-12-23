// The spend ledger the monitoring work draws on.
//
// The interface lives in @fluxradar/ai because the SpendGuard provider decorator
// is generic over it; this module is where the API chooses an implementation.
// The database-backed ledger (atomic conditional UPDATE on MonitoringBudget and
// ServiceBudgetDay) arrives with the queue and budgets package. Until then the
// default refuses every reservation, so nothing that spends money can run
// without its budget being wired.

import { FailClosedSpendLedger, type SpendLedger } from '@fluxradar/ai';

export type {
  SpendLedger,
  SpendReservation,
  SpendReservationRequest,
  SpendScope,
  SpendSettlement,
} from '@fluxradar/ai';

export const failClosedSpendLedger: SpendLedger = new FailClosedSpendLedger();
