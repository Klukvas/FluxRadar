// @vitest-environment node
import { aboutCopy } from './about-copy';
import { freeCheckLinkCopy } from './free-check-link';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Window } from 'happy-dom';
import { geoAuditCopy } from './geo-audit-copy';
import { copy } from './i18n';
import { pricingPageCopy } from './pricing-page-copy';
import { exampleReportContent } from './example-report-content';
import { russianExampleNote } from './example-report-copy.ru';
import { EXAMPLE_RULE_IDS } from './example-report-fixture';
import { problemTitle } from './finding-explainers';
import { PUBLIC_LOCALES, PUBLIC_PAGE_PATHS, publicPagePath } from './public-page-routing';
import { staticPublicFiles } from './static-public-render';

const template = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
describe('public first-response HTML', () => {
  const files = staticPublicFiles(template);
  // Eleven public pages in three locales. The count is spelled out so that a
  // page or a locale added to the routing and forgotten in the prerender is a
  // failure here, rather than a URL that silently serves the English shell.
  const documents = PUBLIC_LOCALES.length * Object.keys(PUBLIC_PAGE_PATHS).length;
  it(`renders all ${documents} locale documents without a browser or network`, () => {
    expect(documents).toBe(33);
    expect(files).toHaveLength(documents);
    expect(new Set(files.map((file) => file.fileName)).size).toBe(documents);
    for (const file of files) {
      expect(file.html.match(/<h1\b/g)).toHaveLength(1);
      expect(file.html).toContain('data-public-snapshot=');
      expect(file.html).not.toContain('<div id="root"></div>');
      expect(file.html).toContain('<noscript>');
      expect(file.html).not.toContain('application/json');
      // The locale a file belongs to is its directory prefix; English has none.
      const locale =
        PUBLIC_LOCALES.find((language) => file.fileName.startsWith(`${language}/`)) ?? 'en';
      expect(file.html).toContain(`<html lang="${locale}">`);
      expect(file.html).toContain(`href="${publicPagePath('checks', locale)}"`);
    }
  });

  const { DOMParser } = new Window();
  const parser = new DOMParser();
  const buyerPages = [
    ['pricing', pricingPageCopy],
    ['geo-audit', geoAuditCopy],
  ] as const;
  const buyerDocuments = buyerPages.flatMap(([slug, titles]) =>
    PUBLIC_LOCALES.map((language) => {
      const path = language === 'en' ? slug : `${language}/${slug}`;
      const file = files.find((item) => item.fileName === `${path}/index.html`);
      if (!file) throw new Error(`Missing prerender for /${path}`);
      const main = parser.parseFromString(file.html, 'text/html').querySelector('main');
      if (!main) throw new Error(`Missing main content for /${path}`);
      return { path, language, main, title: titles[language].title };
    }),
  );

  it.each(buyerDocuments)(
    'renders the localized H1 and both purchase buttons at /$path',
    ({ language, main, title }) => {
      expect(Array.from(main.querySelectorAll('h1'), (h1) => h1.textContent)).toEqual([title]);
      const labels = Array.from(main.querySelectorAll('button'), (button) => button.textContent);
      for (const label of [
        copy[language].pricing.chooseBasic,
        copy[language].pricing.chooseComplete,
      ]) {
        expect(labels.some((text) => text.includes(label))).toBe(true);
      }
    },
  );

  it.each(buyerDocuments)('distinguishes Free from the paid offers at /$path', ({ language, main, path }) => {
    const labels = Array.from(main.querySelectorAll('button'), (node) => node.textContent);
    expect(main.querySelector('table')).toBeNull();
    if (path.endsWith('pricing')) {
      expect(main.querySelectorAll('.home__plan')).toHaveLength(2);
      expect(labels).toContain(freeCheckLinkCopy[language].pricing);
      expect(main.textContent).toContain(copy[language].pricing.freeNote);
    } else {
      expect(labels).toContain(copy[language].home.hero.submit);
      const note = main.querySelector('.home__site-hint')?.textContent;
      expect(note).toContain(copy[language].home.hero.scope);
      expect(note).toContain(copy[language].home.hero.linkNote);
    }
  });

  it.each(PUBLIC_LOCALES)('keeps the public operator information limited in %s', (language) => {
    const url = publicPagePath('about', language);
    const file = files.find((item) => '/' + item.fileName === url + '/index.html')!;
    const doc = parser.parseFromString(file.html, 'text/html');
    expect(doc.querySelector('h1')?.textContent).toBe(aboutCopy[language].title);
    expect(doc.querySelector('main')?.textContent).toContain(aboutCopy[language].operator);
    expect(doc.querySelector('main')?.textContent).toContain('3650600237');
    expect(doc.querySelector('main')?.textContent).toContain('2010350000000049793');
    expect(doc.querySelector('main a[href="mailto:support@fluxradar.net"]')).not.toBeNull();
    expect(doc.querySelector('.legal-section a[href="' + publicPagePath('terms', language) + '"]')).not.toBeNull();
    expect(doc.querySelector('a[href^="tel:"]')).toBeNull();
    expect(doc.querySelector('main')?.textContent).not.toMatch(/07400|Бровар|Brovary/);
    expect(file.html.split('<noscript>')[1]).toContain('href="' + url + '"');
  });

  it.each(PUBLIC_LOCALES)('publishes the two exact USD offers in %s', (language) => {
    for (const page of ['home', 'pricing', 'geoAudit'] as const) {
      const path = publicPagePath(page, language);
      const file = files.find((item) => item.fileName === (path === '/' ? '' : path.slice(1) + '/') + 'index.html')!;
      const doc = parser.parseFromString(file.html, 'text/html');
      const script = doc.querySelector('script[data-fluxradar-seo="structured-data"]');
      const schema = JSON.parse(script?.textContent ?? '{}');
      const offers = schema.offers ?? schema['@graph'].map((node: { offers: unknown }) => node.offers);
      expect(offers.map((offer: { price: string | number; priceCurrency: string }) =>
        [Number(offer.price), offer.priceCurrency],
      )).toEqual([[39, 'USD'], [87, 'USD']]);
      if (page !== 'geoAudit') {
        expect(doc.querySelectorAll('.home__plan')).toHaveLength(2);
        expect(doc.querySelector('.home__pricing-grid table')).toBeNull();
      }
    }
  });

  // Every locale must reach the same eleven documents: a page that exists in
  // two locales and not the third is a dead link in the third one's footer.
  it('writes the same page set in every locale', () => {
    for (const language of PUBLIC_LOCALES) {
      const prefix = language === 'en' ? '' : `${language}/`;
      const names = files
        .map((file) => file.fileName)
        .filter((name) =>
          language === 'en'
            ? !PUBLIC_LOCALES.some((other) => other !== 'en' && name.startsWith(`${other}/`))
            : name.startsWith(prefix),
        );
      expect(names.length, language).toBe(Object.keys(PUBLIC_PAGE_PATHS).length);
    }
  });
  // The first response is the whole document for a reader with JavaScript off,
  // and for the crawler that indexes /ru/example-report. The example's six
  // problems are translated for the Russian page
  // (`example-report-content.ts`), so the prerender has to carry the Russian
  // words and the note that says they are a translation — not the English
  // shell, and not the Ukrainian findings the page used to show.
  it('prerenders the Russian example translated, with the note that says so', () => {
    const russian = files.find((file) => file.fileName === 'ru/example-report/index.html')?.html;
    if (russian === undefined) throw new Error('expected the Russian example document');

    for (const ruleId of EXAMPLE_RULE_IDS) {
      const finding = exampleReportContent.ru.findings[ruleId];
      if (finding === undefined) throw new Error(`no Russian words for ${ruleId}`);
      expect(russian, ruleId).toContain(finding.title);
      expect(russian, ruleId).not.toContain(problemTitle(ruleId, 'uk'));
    }
    expect(russian).toContain(russianExampleNote);
    expect(russian).toContain('example-translation');

    // And the Ukrainian document is the document it always was.
    const ukrainian = files.find((file) => file.fileName === 'uk/example-report/index.html')?.html;
    if (ukrainian === undefined) throw new Error('expected the Ukrainian example document');
    for (const ruleId of EXAMPLE_RULE_IDS) {
      expect(ukrainian, ruleId).toContain(problemTitle(ruleId, 'uk'));
    }
    expect(ukrainian).not.toContain('example-translation');
  });

  it('describes actual service offers without merchant inventory or invented reviews', () => {
    const home = files.find((file) => file.fileName === 'index.html')?.html ?? '';
    expect(home).toContain('"@type":"Service"');
    expect(home).not.toMatch(/"@type":"Product"|aggregateRating|InStock|shippingDetails/);
    expect(home).toContain('"price":"39"');
    expect(home).toContain('"price":"87"');
  });
});
