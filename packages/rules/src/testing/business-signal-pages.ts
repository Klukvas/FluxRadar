import { FIXTURE_ORIGIN, htmlContext, siteContext } from './fixture-harness.js';

// Test-only page builders for the business-signals suites. Not exported from
// the package; every page carries enough body copy to be `readable()`.

export const FILLER =
  '<main><h1>Квіти з доставкою</h1><p>Ми доставляємо свіжі букети по всьому місту щодня, складаємо композиції під подію і допомагаємо обрати подарунок для близьких людей.</p></main>';

export function shopPage(options: {
  readonly header?: string;
  readonly body?: string;
  readonly footer?: string;
  readonly head?: string;
}): string {
  return (
    `<!doctype html><html lang="uk"><head><title>Shop</title>${options.head ?? ''}</head><body>` +
    `<header>${options.header ?? '<a href="/">Головна</a>'}</header>` +
    `${FILLER}${options.body ?? ''}` +
    `<footer>${options.footer ?? ''}</footer></body></html>`
  );
}

/** A one-page crawl whose page is the entry page `/`, as a real scan's would be. */
export function homeContext(html: string) {
  return htmlContext(html, { path: '/' });
}

export const HOME_URL = `${FIXTURE_ORIGIN}/`;

/**
 * A catalog page the size a real shop serves: a nested nav, a product grid and
 * a footer — about 460 anchors and 47 KB. Used to keep the extractor linear.
 */
export function catalogPage(index: number, products = 420): string {
  const nav = Array.from(
    { length: 40 },
    (_unused, item) => `<li><a href="/category/${item}">Категорія ${item}</a></li>`,
  ).join('');
  const cards = Array.from(
    { length: products },
    (_unused, item) =>
      `<div class="card"><a href="/p/${index}-${item}"><img src="/i/${item}.jpg" alt=""><span>Букет ${item}</span></a><div class="price">${item} грн</div></div>`,
  ).join('');
  return (
    `<!doctype html><html lang="uk"><head><title>Каталог ${index}</title></head><body>` +
    `<header><div class="wrap"><ul class="menu">${nav}</ul></div></header>` +
    `<main><div class="wrap"><h1>Каталог ${index}</h1><p>Свіжі букети з доставкою по місту щодня, композиції під подію і подарунки.</p><div class="grid">${cards}</div></div></main>` +
    `<footer><div class="social"><a href="https://www.instagram.com/shop/"><svg></svg></a><a href="https://www.facebook.com/shop"><svg></svg></a></div><p>Розробка сайту — <a href="https://studio.example">Studio</a></p></footer>` +
    `</body></html>`
  );
}

export function catalogSite(pageCount: number, products = 420) {
  return siteContext({
    pages: Array.from({ length: pageCount }, (_unused, index) => ({
      path: index === 0 ? '/' : `/catalog/${index}`,
      html: catalogPage(index, products),
      depth: index === 0 ? 0 : 1,
    })),
  });
}
