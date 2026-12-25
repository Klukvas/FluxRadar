import { runSpendLedgerContract } from './spend-ledger-contract.js';
import { InMemorySpendLedger } from './in-memory-spend-ledger.js';

runSpendLedgerContract('InMemorySpendLedger', {
  scope: { kind: 'weekly-runs', accountId: 'acc-contract' },
  create: (capMicroUsd) => new InMemorySpendLedger(capMicroUsd),
  committed: (ledger) => (ledger as InMemorySpendLedger).committedMicroUsd,
});
