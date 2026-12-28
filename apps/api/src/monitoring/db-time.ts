// Dates in raw SQL. Our columns are `timestamp(3)` without a zone and hold UTC, while a
// bound Date is read in the session's zone: on a database set to another one a live lease
// reads as expired and no period budget row matches. Every Date that goes into raw SQL
// goes through here.

import { Prisma } from '@prisma/client';

/** A date as the columns hold it: UTC without a zone. */
export function utcTimestamp(date: Date): Prisma.Sql {
  return Prisma.sql`${date.toISOString()}::timestamptz AT TIME ZONE 'UTC'`;
}
