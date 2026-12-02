// The extractor must stay linear in the size of each page and of the crawl. A
// first version read every product link's ancestors as text: 8.8 s on 100
// catalog pages and out of memory at 1000. These tests compare the extractor
// with work the same machine does on the same input — parsing the HTML, or the
// same extractor on a smaller page — so they hold on a slow runner and still
// fail the moment per-link work stops being bounded.

import type { PageSnapshot } from '@fluxradar/crawler';
import { describe, expect, it } from 'vitest';

import type { SiteContext } from '../../engine/types.js';
import { parsePage } from '../../seo/dom.js';
import { catalogSite, homeContext, shopPage } from '../../testing/business-signal-pages.js';
import { runSeoRule } from '../../testing/fixture-harness.js';
import { readable } from '../local-business.js';
import { businessSignalsOf } from './index.js';
import { sitePages } from './site-pages.js';

function elapsed(work: () => unknown): number {
  const started = performance.now();
  work();
  return performance.now() - started;
}

/**
 * Time to parse a crawl's pages and read their text (what every page rule
 * already pays), then the extractor's own time on the same parsed pages.
 */
function parseThenExtract(ctx: SiteContext): { readonly parse: number; readonly extract: number } {
  const parse = elapsed(() =>
    ctx.crawl.pages.forEach((page: PageSnapshot) => {
      parsePage(page);
      readable(page);
    }),
  );
  const extract = elapsed(() => businessSignalsOf(ctx));
  return { parse, extract };
}

/** The faster of two runs on fresh crawls, so one GC pause does not decide a test. */
function bestOf(run: () => number): number {
  return Math.min(run(), run());
}

describe('business signals on a large catalog crawl', () => {
  it('costs a small multiple of parsing and reading the same pages', () => {
    // Warm the parser and the extractor's regular expressions first.
    parseThenExtract(catalogSite(5));
    const runs = [parseThenExtract(catalogSite(60)), parseThenExtract(catalogSite(60))];
    const ratio = Math.min(...runs.map((run) => run.extract / run.parse));
    // Bounded per-link work runs at roughly 1.3–2× parsing and reading,
    // depending on the machine; reading ancestors as text per link measured
    // 6.4× here, above this bound.
    expect(ratio).toBeLessThan(4);
  }, 120_000);

  it('grows with links per page, not with their square', () => {
    businessSignalsOf(catalogSite(3, 100));
    const small = bestOf(() => parseThenExtract(catalogSite(20, 150)).extract);
    const large = bestOf(() => parseThenExtract(catalogSite(20, 600)).extract);
    // Four times the links: about 4× when linear, about 16× when quadratic.
    expect(large / small).toBeLessThan(8);
  }, 120_000);

  /** One parent holding `count` worded links, the shape that made per-link walks quadratic. */
  const manyLinks = (tag: string, count: number): string =>
    shopPage({
      body: `<${tag}>${Array.from(
        { length: count },
        (_unused, index) => `text <a href="https://instagram.com/acc${index}">ig</a> `,
      ).join('')}</${tag}>`,
    });

  /** The extractor's and the scored rule's time on an already parsed page. */
  const extractTime = (html: string): number => {
    const ctx = homeContext(html);
    ctx.crawl.pages.forEach((snapshot: PageSnapshot) => parsePage(snapshot));
    return elapsed(() => {
      businessSignalsOf(ctx);
      runSeoRule('SEO-SOCIAL-002', ctx);
    });
  };

  const best = (html: () => string): number =>
    Math.min(extractTime(html()), extractTime(html()), extractTime(html()));

  it('stays linear when one parent holds thousands of links', () => {
    // Review 7: reading every sibling of every link took 27 s per page at 8000.
    extractTime(manyLinks('p', 2000));
    const small = best(() => manyLinks('p', 2000));
    const large = best(() => manyLinks('p', 8000));
    // Four times the links: about 4× when linear, about 16× when quadratic.
    expect(large / small).toBeLessThan(10);
  }, 120_000);

  it('costs the same under a <section> as under a <p>', () => {
    // Review 8: a section's own heading looked up per link took 51 s at 16,000.
    // Same page shape, same machine, same load: only the section path differs,
    // so the parser's own growth on a huge parent cancels out. This pins the
    // bounded section scan as a whole — the memo and the MAX_SIBLINGS slice —
    // not the memo alone: either keeps the lookup constant per link, and an
    // unbounded scan of the section's children fails at about 20×. Dividing by
    // a querySelectorAll baseline did not work here: that query grows ~40×
    // for 8× links on one flat parent and hid the unbounded scan.
    extractTime(manyLinks('section', 2000));
    const section = best(() => manyLinks('section', 8000));
    const paragraph = best(() => manyLinks('p', 8000));
    expect(section / paragraph).toBeLessThan(3);
  }, 120_000);

  it('does not search a huge heading-less block once per link', () => {
    // Review 11: 4000 links after an ~80,000-node block took 89 s per page with
    // the heading-descent bounds removed (the per-sibling memo and the source
    // size cap), 118 ms with them. Timed on the link reads alone (sitePages):
    // the block's own one-off cost in hours and contacts is linear and
    // unrelated, and would hide the per-link search this test is about.
    const links = `<div class="links">${Array.from(
      { length: 4000 },
      (_unused, index) => `<a href="https://instagram.com/acc${index}"><i></i></a>`,
    ).join('')}</div>`;
    const block = (cells: number) =>
      `<div class="catalog">${'<div><span>x</span><i>y</i><b>z</b></div>'.repeat(cells)}</div>`;
    const readLinks = (html: string): number => {
      const ctx = homeContext(html);
      ctx.crawl.pages.forEach((snapshot: PageSnapshot) => parsePage(snapshot));
      return elapsed(() => sitePages(ctx));
    };
    const bestRead = (html: string): number =>
      Math.min(readLinks(html), readLinks(html), readLinks(html));
    readLinks(shopPage({ body: `${block(10)}${links}` }));
    const small = bestRead(shopPage({ body: `${block(10)}${links}` }));
    const large = bestRead(shopPage({ body: `${block(20_000)}${links}` }));
    // The block adds its own text read (about 2×); a per-link search adds 4000×.
    expect(large / small).toBeLessThan(8);
  }, 300_000);

  it('reads the text around an hours block once, not once per sibling', () => {
    // Hours review 3: reading each block's parent took 32 s at 8000 sibling cells.
    const cells = (count: number, cell: string, footer: string): string =>
      shopPage({
        body: `<section>${cell.repeat(count)}</section>`,
        footer: `<div>${footer.repeat(count)}</div>`,
      });
    const page = (count: number) => cells(count, '<span>сб 12 шт</span>', '<span>24/7</span>');
    extractTime(page(2000));
    const small = best(() => page(2000));
    const large = best(() => page(8000));
    // Four times the cells: about 4× when linear, about 16× when quadratic.
    expect(large / small).toBeLessThan(10);
  }, 120_000);

  it('completes a 1000-page crawl at the plan limit', () => {
    const ctx = catalogSite(1000, 60);
    const signals = businessSignalsOf(ctx);
    expect(signals.pagesRead).toBe(1000);
  }, 180_000);
});
