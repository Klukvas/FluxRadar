// Проверки области сканирования (T-07, план §3): origin/поддомены,
// include/exclude-шаблоны, валидация параметров scope.

import type { CrawlScope } from './types.js';

/** Валидирует scope до старта обхода; возвращает разобранный origin. */
export function validateScope(scope: CrawlScope): URL {
  let origin: URL;
  try {
    origin = new URL(scope.origin);
  } catch (error) {
    throw new Error(`crawl: scope.origin is not an absolute URL: ${JSON.stringify(scope.origin)}`, {
      cause: error,
    });
  }
  if (origin.protocol !== 'http:' && origin.protocol !== 'https:') {
    throw new Error(`crawl: scope.origin must be http(s), got "${origin.protocol}"`);
  }
  if (!Number.isInteger(scope.maxPages) || scope.maxPages < 1) {
    throw new Error(`crawl: scope.maxPages must be a positive integer, got ${scope.maxPages}`);
  }
  if (scope.maxDepth !== undefined && (!Number.isInteger(scope.maxDepth) || scope.maxDepth < 0)) {
    throw new Error(`crawl: scope.maxDepth must be a non-negative integer, got ${scope.maxDepth}`);
  }
  if (
    scope.queryPolicy !== undefined &&
    scope.queryPolicy !== 'include' &&
    scope.queryPolicy !== 'ignore'
  ) {
    throw new Error(`crawl: scope.queryPolicy must be "include" or "ignore"`);
  }
  return origin;
}

/**
 * host в scope: сам origin-host, его поддомен при includeSubdomains либо
 * www-двойник, на который увела стартовая страница (CrawlResult.siteTwinHostname).
 */
export function isHostInScope(
  hostname: string,
  originHostname: string,
  includeSubdomains: boolean,
  siteTwinHostname?: string,
): boolean {
  if (hostname === originHostname || hostname === siteTwinHostname) {
    return true;
  }
  return includeSubdomains && hostname.endsWith(`.${originHostname}`);
}

const IPV4_LITERAL = /^\d{1,3}(\.\d{1,3}){3}$/;

/**
 * `a.com` и `www.a.com` — одна пара хостов одного сайта, в любую сторону.
 *
 * Только приставка `www.` и ничего шире: редирект главной на `shop.a.com`,
 * припаркованный домен или маркетплейс сайтом владельца не становятся. У IP и
 * однословного имени (`localhost`) двойника нет.
 */
export function isWwwTwin(hostname: string, originHostname: string): boolean {
  const [bare, prefixed] =
    hostname.length < originHostname.length
      ? [hostname, originHostname]
      : [originHostname, hostname];
  return (
    prefixed === `www.${bare}` &&
    bare.includes('.') &&
    !bare.startsWith('www.') &&
    !bare.startsWith('[') &&
    !IPV4_LITERAL.test(bare)
  );
}

/**
 * URL в форме, в которой обход его дедупит: queryPolicy 'ignore' срезает query.
 *
 * Отдельная функция, а не две строки внутри enqueue, потому что спрашивает об
 * этом не только обход: правила графа ссылок (SEO-TECH-009/010/011) обязаны
 * приводить найденный href к ТОМУ ЖЕ ключу — иначе ссылка на `/p?page=2`
 * выглядит адресом, о котором обход не отчитался, хотя он прочитал `/p`.
 * Возвращается новый URL: аргумент вызывающего не меняется.
 */
export function applyQueryPolicy(url: URL, policy: CrawlScope['queryPolicy']): URL {
  if (policy !== 'ignore') {
    return url;
  }
  const withoutQuery = new URL(url.href);
  withoutQuery.search = '';
  return withoutQuery;
}

/**
 * Include/exclude-шаблоны по pathname: exclude сильнее include; при заданных
 * includePatterns требуется совпадение хотя бы с одним. Шаблон — полное
 * совпадение, `*` матчит любую последовательность символов (включая `/`).
 */
export function isPathnameAllowedByPatterns(
  pathname: string,
  scope: Pick<CrawlScope, 'includePatterns' | 'excludePatterns'>,
): boolean {
  const excluded = (scope.excludePatterns ?? []).some((pattern) => matchesGlob(pattern, pathname));
  if (excluded) {
    return false;
  }
  const includes = scope.includePatterns ?? [];
  if (includes.length === 0) {
    return true;
  }
  return includes.some((pattern) => matchesGlob(pattern, pathname));
}

function matchesGlob(pattern: string, pathname: string): boolean {
  const regexBody = pattern.split('*').map(escapeRegExp).join('[^]*');
  return new RegExp(`^${regexBody}$`).test(pathname);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
