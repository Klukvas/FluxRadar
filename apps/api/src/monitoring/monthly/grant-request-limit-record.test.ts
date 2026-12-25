import { describe, expect, it } from 'vitest';

import {
  grantRequestLimitOfMetadata,
  recordedGrantRequestLimit,
  withGrantRequestLimit,
} from './grant-request-limit-record.ts';

describe('the recorded grant request limit', () => {
  it('is written beside what the row already says, never over it', () => {
    const written = withGrantRequestLimit(JSON.stringify({ grantStop: 'budget', other: [1] }), 40);
    expect(JSON.parse(written)).toEqual({ grantStop: 'budget', other: [1], grantRequestLimit: 40 });
  });

  it.each([['not json'], ['[1,2]'], ['null'], ['"text"']])(
    'is written onto a row whose metadata is %s',
    (metadata) => {
      expect(JSON.parse(withGrantRequestLimit(metadata, 40))).toEqual({ grantRequestLimit: 40 });
    },
  );

  it('reads back only a positive whole number', () => {
    expect(grantRequestLimitOfMetadata('{"grantRequestLimit":25}')).toBe(25);
    for (const bad of ['{}', '{"grantRequestLimit":0}', '{"grantRequestLimit":-3}']) {
      expect(grantRequestLimitOfMetadata(bad)).toBeNull();
    }
    for (const bad of ['{"grantRequestLimit":2.5}', '{"grantRequestLimit":"25"}', 'oops']) {
      expect(grantRequestLimitOfMetadata(bad)).toBeNull();
    }
  });

  it('takes the smallest limit any row carries, and none from a scan that recorded none', () => {
    expect(
      recordedGrantRequestLimit(['{}', '{"grantRequestLimit":50}', '{"grantRequestLimit":20}']),
    ).toBe(20);
    expect(recordedGrantRequestLimit(['{}', '{"grantStop":"budget"}'])).toBeNull();
    expect(recordedGrantRequestLimit([])).toBeNull();
  });
});
