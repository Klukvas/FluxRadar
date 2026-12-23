// Runs the time-driven housekeeping of monitoring at a chosen moment, so a QA run
// can see what a week, a month or a year later does without waiting for it.
//
//   node --env-file-if-exists=../../.env scripts/monitoring-qa-clock.ts --now 2027-06-01T12:00:00Z
//
// Base version: the retention sweep, which is the only clock-driven work the
// foundation ships. The scheduler package adds `--weeks` (tick and drain with
// the injected clock). Refuses any database that is not on this machine.

import { PrismaClient } from '@prisma/client';

import { runRetentionSweep } from '../src/data-retention.ts';
import { readFlag, requireLocalDatabaseUrl } from './qa-local-database.ts';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const databaseUrl = requireLocalDatabaseUrl();
  const rawNow = readFlag(args, 'now');
  if (rawNow === null) throw new Error('--now <ISO date> is required');
  const now = new Date(rawNow);
  if (Number.isNaN(now.getTime())) throw new Error('--now must be an ISO date');

  const prisma = new PrismaClient({ datasourceUrl: databaseUrl });
  try {
    const result = await runRetentionSweep(prisma, now, null);
    process.stdout.write(`${JSON.stringify({ now: now.toISOString(), retention: result })}\n`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
