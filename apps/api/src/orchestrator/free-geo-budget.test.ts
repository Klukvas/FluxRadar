// The Free preview's product-wide ceiling without a database: how it is read at
// boot and what a refusal logs. The counting itself is free-geo-budget.db.test.ts.

import type { PrismaClient } from '@prisma/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { silentLogger } from '../http/logger.ts';
import { createApp } from '../index.ts';
import {
  DEFAULT_FREE_GEO_PREVIEW_DAILY_LIMIT,
  FREE_GEO_PREVIEW_DAILY_LIMIT_ENV,
  readFreeGeoPreviewDailyLimit,
  reserveFreeGeoPreview,
} from './free-geo-budget.ts';

const env = (value: string): NodeJS.ProcessEnv => ({ [FREE_GEO_PREVIEW_DAILY_LIMIT_ENV]: value });

describe('readFreeGeoPreviewDailyLimit', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('defaults when unset or blank', () => {
    expect(readFreeGeoPreviewDailyLimit({})).toBe(DEFAULT_FREE_GEO_PREVIEW_DAILY_LIMIT);
    expect(readFreeGeoPreviewDailyLimit(env('  '))).toBe(100);
  });

  it('accepts whole numbers, zero included', () => {
    expect(readFreeGeoPreviewDailyLimit(env('25'))).toBe(25);
    expect(readFreeGeoPreviewDailyLimit(env('0'))).toBe(0);
  });

  it.each(['-1', '1.5', 'abc', '1e9', '0x10', '+5', ' 5 ', '100001'])(
    'refuses %j and names the variable',
    (value) => {
      expect(() => readFreeGeoPreviewDailyLimit(env(value))).toThrow(
        FREE_GEO_PREVIEW_DAILY_LIMIT_ENV,
      );
    },
  );

  it('stops the app from being built on a value it cannot read', () => {
    vi.stubEnv(FREE_GEO_PREVIEW_DAILY_LIMIT_ENV, 'many');
    expect(() => createApp({ prisma: {} as PrismaClient, logger: silentLogger })).toThrow(
      FREE_GEO_PREVIEW_DAILY_LIMIT_ENV,
    );
  });
});

describe('a refused preview', () => {
  it('logs every refusal and warns once per UTC day', async () => {
    const info = vi.fn();
    const warn = vi.fn();
    let now = new Date('2026-12-30T23:59:00.000Z');
    const deps = {
      // A zero ceiling is refused before the database is touched.
      prisma: {} as PrismaClient,
      logger: { info, warn, error: vi.fn() },
      now: () => now,
      freeGeoPreviewDailyLimit: 0,
    };

    expect(await reserveFreeGeoPreview(deps, 'scan-1')).toBe(false);
    expect(await reserveFreeGeoPreview(deps, 'scan-2')).toBe(false);
    expect(info).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(1);

    now = new Date('2026-12-31T00:00:00.000Z');
    await reserveFreeGeoPreview(deps, 'scan-3');
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
