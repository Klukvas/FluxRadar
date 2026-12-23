import { describe, expect, it } from 'vitest';

import { isSafeNavigationTarget } from './SubscriptionNavigation';

const development = { allowLoopback: true };
const production = { allowLoopback: false };

describe('where the subscription screen may navigate', () => {
  it.each([
    ['https://billing.creem.io/p/abc', true],
    ['https://checkout.creem.io/pay?x=1', true],
    ['https://creem.io/checkout', true],
    ['https://evil.example/billing.creem.io', false],
    ['https://creem.io.evil.example/pay', false],
    ['https://notcreem.io/pay', false],
    ['https://user@evil.example/pay', false],
    ['http://127.0.0.1:4010/portal', true],
    ['http://localhost:4010/portal', true],
    ['http://billing.creem.io/p/abc', false],
    ['javascript:alert(1)', false],
    ['data:text/html,<p>x</p>', false],
    ['//billing.creem.io/p/abc', false],
    ['/relative/path', false],
    ['', false],
  ])('%s -> %s (development)', (url, allowed) => {
    expect(isSafeNavigationTarget(url, development)).toBe(allowed);
  });

  it.each([
    ['https://billing.creem.io/p/abc', true],
    ['https://pay.example/ch_1', false],
    ['http://127.0.0.1:4010/portal', false],
    ['http://localhost:4010/portal', false],
  ])('%s -> %s (production)', (url, allowed) => {
    expect(isSafeNavigationTarget(url, production)).toBe(allowed);
  });
});
