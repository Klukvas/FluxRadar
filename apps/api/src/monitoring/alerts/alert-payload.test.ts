import { describe, expect, it } from 'vitest';

import { readAlertPayload } from './alert-payload.ts';

describe('the retired flag of an alert payload', () => {
  it('reads a retired episode as retired, so the screen never calls it fixed', () => {
    expect(readAlertPayload(JSON.stringify({ domain: 'a.example', retired: true })).retired).toBe(
      true,
    );
  });

  it.each([
    ['no flag', { domain: 'a.example' }],
    ['a false flag', { domain: 'a.example', retired: false }],
  ])('reads %s as not retired', (_label, payload) => {
    expect(readAlertPayload(JSON.stringify(payload)).retired).toBe(false);
  });

  it.each([['not json'], ['{"retired":"yes"}']])(
    'reads an unreadable payload (%s) as not retired',
    (json) => {
      expect(readAlertPayload(json).retired).toBe(false);
    },
  );
});
