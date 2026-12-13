// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { PUBLIC_ROOT, cleanPath, sitemapPaths } from './public-site-test-support';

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

  it('links only to pages the sitemap publishes', () => {
    const published = new Set(sitemapPaths());
    const links = linkedPaths(LLMS_TXT);
    expect(links.length).toBeGreaterThan(5);
    expect(links.filter((path) => !published.has(path))).toEqual([]);
  });
});
