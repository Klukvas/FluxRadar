// @vitest-environment node
//
// With monitoring off the public site must be exactly what it was before the
// feature existed: the home page and the pricing page, in every language, are
// pinned by hash to the prerender of the release this feature branched from.
//
// A deliberate change to either page's copy or markup makes this fail on
// purpose. Regenerate the pins with
//   UPDATE_PRERENDER_GOLDEN=1 npx vitest run src/monitoring/monitoring-prerender-golden.test.ts
// and review the diff of prerender-golden.json together with the page change.

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { staticPublicFiles } from '../static-public-render';

const template = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const goldenUrl = new URL('./prerender-golden.json', import.meta.url);

function hashOf(html: string): string {
  return createHash('sha256').update(html).digest('hex');
}

const files = staticPublicFiles(template);

describe('the public prerender with monitoring off', () => {
  it('keeps the home and pricing pages identical to the pinned release', () => {
    const golden = JSON.parse(readFileSync(goldenUrl, 'utf8')) as Record<string, string>;
    const current = Object.fromEntries(
      Object.keys(golden).map((fileName) => {
        const file = files.find((item) => item.fileName === fileName);
        if (file === undefined) throw new Error(`Missing prerender for ${fileName}`);
        return [fileName, hashOf(file.html)];
      }),
    );
    if (process.env.UPDATE_PRERENDER_GOLDEN === '1') {
      writeFileSync(goldenUrl, `${JSON.stringify(current, null, 2)}\n`);
      return;
    }
    expect(current).toEqual(golden);
  });

  it('never mentions monitoring on any public page', () => {
    const mentions = files.filter((file) => /\/monitoring\b|monitoringEnabled/i.test(file.html));
    expect(mentions.map((file) => file.fileName)).toEqual([]);
  });
});
