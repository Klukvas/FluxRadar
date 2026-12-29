import { describe, expect, it } from 'vitest';

import { activationRefusal, activationsAllowed, selectSitesToPause } from './limits.ts';

const site = (id: string, day: number) => ({
  id,
  activatedAt: new Date(Date.UTC(2027, 0, day)),
});

describe('activationRefusal', () => {
  const limits = { siteLimit: 3, activeSites: 0, activationsUsed: 0, activationsAllowed: 4 };

  it('allows an activation inside both limits', () => {
    expect(activationRefusal(limits)).toBeNull();
    expect(activationRefusal({ ...limits, activeSites: 2, activationsUsed: 3 })).toBeNull();
  });

  it('refuses at the site limit, naming it before the swap limit', () => {
    expect(activationRefusal({ ...limits, activeSites: 3, activationsUsed: 9 })).toBe('site-limit');
  });

  it('refuses at the swap limit', () => {
    expect(activationRefusal({ ...limits, activeSites: 1, activationsUsed: 4 })).toBe('swap-limit');
  });

  it('allows the site limit plus the configured allowance', () => {
    expect(activationsAllowed(3, 1)).toBe(4);
    expect(activationsAllowed(10, 0)).toBe(10);
  });
});

describe('selectSitesToPause', () => {
  const sites = [site('a', 1), site('b', 2), site('c', 3), site('d', 4)];

  it('pauses nothing within the limit', () => {
    expect(selectSitesToPause(sites, 4)).toEqual([]);
    expect(selectSitesToPause(sites, 9)).toEqual([]);
  });

  it('keeps the oldest activations by default', () => {
    expect(selectSitesToPause(sites, 2)).toEqual(['c', 'd']);
  });

  it('honours the sites the customer chose to keep, then the oldest', () => {
    expect(selectSitesToPause(sites, 2, ['d'])).toEqual(['b', 'c']);
    expect(selectSitesToPause(sites, 2, ['c', 'd'])).toEqual(['a', 'b']);
  });

  it('breaks activation ties by id so the choice is stable', () => {
    const tied = [site('y', 1), site('x', 1), site('z', 1)];
    expect(selectSitesToPause(tied, 1)).toEqual(['y', 'z']);
  });

  it('does not mutate its input', () => {
    const input = [site('b', 2), site('a', 1)];
    selectSitesToPause(input, 1);
    expect(input.map((entry) => entry.id)).toEqual(['b', 'a']);
  });
});
