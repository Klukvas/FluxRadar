// A client whose sessions sit in another time zone: a Date bound to raw SQL without
// `utcTimestamp` then fails on a database set to UTC as well.

import type { Prisma, PrismaClient } from '@prisma/client';

type Tx = Prisma.TransactionClient;

const RAW_METHODS = ['$executeRaw', '$queryRaw', '$executeRawUnsafe', '$queryRawUnsafe'] as const;
type RawMethod = (typeof RAW_METHODS)[number];

const isRawMethod = (key: string | symbol): key is RawMethod =>
  (RAW_METHODS as readonly (string | symbol)[]).includes(key);

/** Runs every interactive transaction, and every raw call outside one, in `zone`. */
export function inTimeZone(
  prisma: PrismaClient,
  zone: string,
  wrap: (tx: Tx) => Tx = (tx) => tx,
): PrismaClient {
  const run = (work: (tx: Tx) => Promise<unknown>, options?: object) => {
    // The array form holds queries already bound to the client's own session.
    if (Array.isArray(work)) {
      throw new TypeError('inTimeZone takes an interactive $transaction only, not an array');
    }
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('TimeZone', ${zone}, true)`;
      return work(wrap(tx));
    }, options);
  };
  // A raw call made outside a transaction needs a transaction of its own to carry the zone.
  const raw =
    (method: RawMethod) =>
    (...args: unknown[]) =>
      run((tx) => (tx[method] as (...values: unknown[]) => Promise<unknown>).apply(tx, args));
  return new Proxy(prisma, {
    get: (target, key) => {
      if (key === '$transaction') return run;
      return isRawMethod(key) ? raw(key) : Reflect.get(target, key);
    },
  });
}
