// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { PUBLIC_ROOT, cleanPath, sitemapPaths } from './public-site-test-support';

import { TARIFF_PRICES_USD } from './tariff-prices';

const tariffsSource = readFileSync(
  resolve(process.cwd(), '../../packages/contracts/src/tariffs.ts'),
  'utf8',
);

// nginx serves .txt as text/plain with no charset, so a reader may decode the
// file as Latin-1: anything outside ASCII would arrive garbled.
const LLMS_TXT = readFileSync(resolve(PUBLIC_ROOT, 'llms.txt'), 'utf8');
const SITE_ORIGIN = 'https://fluxradar.net';

function linkedPaths(text: string): readonly string[] {
  return Array.from(text.matchAll(/\]\((https:\/\/fluxradar\.net[^)\s]*)\)/g), (match) =>
    cleanPath(new URL(match[1] ?? SITE_ORIGIN).pathname),
  );
}

describe('llms.txt', () => {
  it('is plain ASCII', () => {
    expect(Array.from(LLMS_TXT).every((character) => character.charCodeAt(0) < 128)).toBe(true);
  });

  it('starts with the product name as its only H1', () => {
    expect(LLMS_TXT.startsWith('# FluxRadar\n')).toBe(true);
    expect(LLMS_TXT.match(/^# /gm)).toHaveLength(1);
  });

  it.each(['Basic', 'Complete'] as const)('publishes the current %s tariff', (plan) => {
    const row = tariffsSource.match(new RegExp(`^  ${plan}: \\{([\\s\\S]*?)^  \\},`, 'm'))?.[1];
    if (!row) throw new Error(`Missing tariff for ${plan}`);
    function limit(field: 'urlLimit' | 'retentionDays'): number {
      const match = row?.match(new RegExp(`^    ${field}: ([\\d_]+),`, 'm'));
      if (!match?.[1]) throw new Error(`Missing ${field} for ${plan}`);
      return Number(match[1].replaceAll('_', ''));
    }
    const line = LLMS_TXT.split('\n').find((entry) => entry.startsWith(`- ${plan},`));
    expect(line).toContain(`- ${plan}, $${TARIFF_PRICES_USD[plan]}:`);
    expect(line).toContain(`up to ${limit('urlLimit').toLocaleString('en-US')} crawled URLs`);
    expect(line).toContain(`results kept for ${limit('retentionDays')} days`);
  });

  it('links only to pages the sitemap publishes', () => {
    const published = new Set(sitemapPaths());
    const links = linkedPaths(LLMS_TXT);
    expect(links.length).toBeGreaterThan(5);
    expect(links).toEqual(expect.arrayContaining(['/pricing', '/geo-audit']));
    expect(links.filter((path) => !published.has(path))).toEqual([]);
  });
});
