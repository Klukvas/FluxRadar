// The zoned client of the database tests: if one of its roads stayed in the session's
// own zone, a test using it would pass with a Date bound wrongly.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { inTimeZone } from './db-time-test-support.ts';

const ZONE = 'Pacific/Chatham';
/** Raises unless the session that runs it is in `ZONE`. */
const RAISE_OUTSIDE_ZONE = `DO $$ BEGIN
  IF current_setting('TimeZone') <> '${ZONE}' THEN RAISE EXCEPTION 'outside the zone'; END IF;
END $$`;

let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
});

afterAll(async () => {
  await db.cleanup();
});

describe('inTimeZone', () => {
  const SHOW = `SELECT current_setting('TimeZone') AS "zone"`;

  it('reads in the zone through both raw query calls', async () => {
    const zoned = inTimeZone(db.prisma, ZONE);

    expect(await zoned.$queryRaw`SELECT current_setting('TimeZone') AS "zone"`).toEqual([
      { zone: ZONE },
    ]);
    expect(await zoned.$queryRawUnsafe(SHOW)).toEqual([{ zone: ZONE }]);
  });

  it('writes in the zone through both raw execute calls', async () => {
    const zoned = inTimeZone(db.prisma, ZONE);

    await expect(db.prisma.$executeRawUnsafe(RAISE_OUTSIDE_ZONE)).rejects.toThrow(
      'outside the zone',
    );
    await expect(zoned.$executeRawUnsafe(RAISE_OUTSIDE_ZONE)).resolves.toBeDefined();
    await expect(
      zoned.$transaction((tx) => tx.$executeRawUnsafe(RAISE_OUTSIDE_ZONE)),
    ).resolves.toBeDefined();
  });

  it('passes the values of an unsafe query on', async () => {
    const zoned = inTimeZone(db.prisma, ZONE);

    expect(await zoned.$queryRawUnsafe('SELECT $1::text AS "value"', 'kept')).toEqual([
      { value: 'kept' },
    ]);
  });

  it('refuses the array form of a transaction', () => {
    const zoned = inTimeZone(db.prisma, ZONE);

    expect(() => zoned.$transaction([])).toThrow('interactive $transaction only');
  });
});
