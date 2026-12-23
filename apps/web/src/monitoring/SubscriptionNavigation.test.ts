import { describe, expect, it } from 'vitest';

import { isSafeNavigationTarget } from './SubscriptionNavigation';

describe('where the subscription screen may navigate', () => {
  it.each([
    ['https://billing.creem.io/p/abc', true],
    ['https://checkout.creem.io/pay?x=1', true],
    ['http://127.0.0.1:4010/portal', true],
    ['http://localhost:4010/portal', true],
    ['http://billing.creem.io/p/abc', false],
    ['javascript:alert(1)', false],
    ['data:text/html,<p>x</p>', false],
    ['//billing.creem.io/p/abc', false],
    ['/relative/path', false],
    ['', false],
  ])('%s -> %s', (url, allowed) => {
    expect(isSafeNavigationTarget(url)).toBe(allowed);
  });
});
