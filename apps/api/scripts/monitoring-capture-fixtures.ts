// Captures what the monitoring engines really answered for a question, as a
// fixture the fake engines can replay later. It makes REAL, PAID provider calls,
// so it needs the explicit --confirm-paid flag and the usual provider keys, and
// it never runs under CI.
//
//   node --env-file-if-exists=../../.env scripts/monitoring-capture-fixtures.ts \
//     --confirm-paid --question "best dentist in Lviv" --out ./fixtures/lviv.json
//
// Base version: the guard and the argument handling. The engines package adds
// the capture itself, so a fixture is only ever written from a response that
// passed the same parsing as production.

import { readFlag } from './qa-local-database.ts';

function main(): void {
  const args = process.argv.slice(2);
  if (!args.includes('--confirm-paid')) {
    throw new Error(
      'Refusing to run: this makes paid provider calls. Pass --confirm-paid to proceed.',
    );
  }
  if (process.env.CI === 'true') {
    throw new Error('Refusing to run in CI.');
  }
  const question = readFlag(args, 'question');
  const out = readFlag(args, 'out');
  if (question === null || out === null) throw new Error('--question and --out are required');
  throw new Error('Capture is added with the visibility engines; nothing was called or written.');
}

try {
  main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
