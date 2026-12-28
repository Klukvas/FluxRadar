import { describe, expect, it } from 'vitest';

import { snapshotClaimKey, snapshotRegistrableDomain } from './domain-key.ts';

describe('the snapshot claim key', () => {
  it.each([
    'https://example.com',
    'https://www.example.com',
    'https://m.example.com',
    'https://M.Example.com.:443/',
    'https://example.com:8443',
    'example.com',
  ])('reads %s as example.com', (domain) => {
    expect(snapshotClaimKey(domain)).toBe('example.com');
  });

  it('keeps one host apart from another and writes it as punycode', () => {
    expect(snapshotClaimKey('https://shop.example.com')).toBe('shop.example.com');
    expect(snapshotClaimKey('https://www.shop.example.com')).toBe('shop.example.com');
    expect(snapshotClaimKey('https://пример.укр')).toBe('xn--e1afmkfd.xn--j1amh');
  });

  it('counts private suffixes as domains of their own', () => {
    expect(snapshotRegistrableDomain('a.example.com')).toBe('example.com');
    expect(snapshotRegistrableDomain('x.github.io')).toBe('x.github.io');
    expect(snapshotRegistrableDomain('y.github.io')).toBe('y.github.io');
  });
});
