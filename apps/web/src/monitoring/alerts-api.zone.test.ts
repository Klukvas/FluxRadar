import { describe, expect, it } from 'vitest';

import { isUtcZone, offeredBrowserZone } from './alerts-api';

describe('offering the browser zone', () => {
  it('offers a zone that is somewhere else while the stored zone is UTC', () => {
    expect(offeredBrowserZone('UTC', 'UTC', 'Europe/Kyiv')).toBe('Europe/Kyiv');
  });

  it('never offers a name for UTC itself, however the system spells it', () => {
    for (const utcName of [
      'Etc/UTC',
      'GMT',
      'Etc/GMT',
      'Zulu',
      'UCT',
      'Etc/Greenwich',
      'Etc/GMT+0',
      'Etc/GMT-0',
      'GMT+0',
      'GMT-0',
    ]) {
      expect(isUtcZone(utcName)).toBe(true);
      expect(offeredBrowserZone('UTC', 'UTC', utcName)).toBeNull();
    }
  });

  it('reads a stored UTC alias as UTC too', () => {
    expect(offeredBrowserZone('Etc/UTC', 'Etc/UTC', 'Europe/Kyiv')).toBe('Europe/Kyiv');
  });

  it('does not take Europe/London for UTC', () => {
    expect(isUtcZone('Europe/London')).toBe(false);
    expect(offeredBrowserZone('UTC', 'UTC', 'Europe/London')).toBe('Europe/London');
  });
});
