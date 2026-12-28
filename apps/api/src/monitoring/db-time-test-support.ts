// A client whose sessions sit in another time zone: a Date bound to raw SQL without
// `utcTimestamp` then fails on a database set to UTC as well.

import type { Prisma, PrismaClient } from '@prisma/client';

type Tx = Prisma.TransactionClient;

/** Runs every interactive transaction, and every raw call outside one, in `zone`. */
export function inTimeZone(
  prisma: PrismaClient,
  zone: string,
  wrap: (tx: Tx) => Tx = (tx) => tx,
): PrismaClient {
  const run = (work: (tx: Tx) => Promise<unknown>, options?: object) =>
    prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('TimeZone', ${zone}, true)`;
      return work(wrap(tx));
    }, options);
  // A raw call made outside a transaction needs a transaction of its own to carry the zone.
  const raw =
    (method: '$executeRaw' | '$queryRaw') =>
    (...args: Parameters<Tx['$executeRaw']>) =>
      run((tx) => tx[method](...args));
  return new Proxy(prisma, {
    get: (target, key) => {
      if (key === '$transaction') return run;
      if (key === '$executeRaw' || key === '$queryRaw') return raw(key);
      return Reflect.get(target, key);
    },
  });
}
