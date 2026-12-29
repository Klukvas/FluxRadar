import { describe, expect, it } from 'vitest';

import { healthCrawlOptions, parseQaOriginMap } from './health-options.ts';

describe('parseQaOriginMap', () => {
  it('maps domains to loopback origins, lower-casing the domain', () => {
    const map = parseQaOriginMap(
      'Fixture.test=http://127.0.0.1:4545, other.test=http://localhost:4546/ ,v6.test=http://[::1]:4547',
    );
    expect([...map]).toEqual([
      ['fixture.test', 'http://127.0.0.1:4545'],
      ['other.test', 'http://localhost:4546'],
      ['v6.test', 'http://[::1]:4547'],
    ]);
  });

  it('skips empty entries', () => {
    expect(parseQaOriginMap('a.test=http://127.0.0.1:1,, ').size).toBe(1);
    expect(parseQaOriginMap('').size).toBe(0);
  });

  it.each([
    'a.test=https://example.com',
    'a.test=http://10.0.0.1:80',
    'a.test=http://169.254.169.254',
    'a.test=http://127.0.0.1.evil.test',
    'a.test=http://user:pw@127.0.0.1:80',
    'a.test=http://127.0.0.1:80/path',
    'a.test=http://127.0.0.1:80/?x=1',
    'a.test=ftp://127.0.0.1',
    'a.test=not a url',
    'a.test=',
    '=http://127.0.0.1:80',
    'no-separator',
  ])('refuses %s without echoing it', (entry) => {
    expect(() => parseQaOriginMap(entry)).toThrow(/entry 1 must be <domain>=<loopback origin>/);
    expect(() => parseQaOriginMap(entry)).not.toThrow(/example\.com|169\.254|user:pw/);
  });

  it('names the position of the bad entry', () => {
    expect(() => parseQaOriginMap('a.test=http://127.0.0.1:1,b.test=http://8.8.8.8')).toThrow(
      /entry 2/,
    );
  });
});

describe('healthCrawlOptions', () => {
  it('is null without a map', () => {
    expect(healthCrawlOptions({ qaOriginMap: null }, 'development')).toBeNull();
    expect(healthCrawlOptions({ qaOriginMap: ' , ' }, undefined)).toBeNull();
  });

  it('is null in production, even with a map', () => {
    expect(
      healthCrawlOptions({ qaOriginMap: 'a.test=http://127.0.0.1:4545' }, 'production'),
    ).toBeNull();
  });

  it('overrides only the mapped domains and allows loopback for them', () => {
    const options = healthCrawlOptions({ qaOriginMap: 'a.test=http://127.0.0.1:4545' }, 'test');
    expect(options?.dangerouslyAllowLoopback).toBe(true);
    expect(options?.originOverride('A.test')).toBe('http://127.0.0.1:4545');
    expect(options?.originOverride('real-site.com')).toBeNull();
  });

  it('fails loudly on a map that points at a non-loopback host', () => {
    expect(() => healthCrawlOptions({ qaOriginMap: 'a.test=http://example.com' }, 'test')).toThrow(
      /MONITORING_QA_ORIGIN_MAP/,
    );
  });
});
