// A small local website for monitoring runs to read: a home page, a page with
// structured data, robots.txt, a sitemap and llms.txt. Nothing on it is real, and it
// listens on loopback only.
//
//   node scripts/monitoring-fixture-site.ts --port 4020
//
// The weekly health check is exercised by switching the site between variants:
//
//   curl -X POST --data robots-block http://127.0.0.1:4020/__variant
//
//   ok            everything answers normally
//   robots-block  robots.txt blocks the assistant search crawlers
//   no-markup     the home page loses its JSON-LD
//   slow          the home page answers after SLOW_DELAY_MS
//   down          every request answers 503
//   blocked-403   every request answers 403, as a firewall would
//   no-llms       /llms.txt answers 404

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

import { readFlag } from './qa-local-database.ts';

const VARIANTS = [
  'ok',
  'robots-block',
  'no-markup',
  'slow',
  'down',
  'blocked-403',
  'no-llms',
] as const;
type Variant = (typeof VARIANTS)[number];

const SLOW_DELAY_MS = 1500;
const MAX_VARIANT_BODY = 64;
const LOOPBACK_PEERS: readonly string[] = ['127.0.0.1', '::1', '::ffff:127.0.0.1'];
/** A directory profile the home page links to, so the dashboard can show "linked from your site". */
const DIRECTORY_PROFILE_URL = 'https://doc.ua/clinic/fixture-dental';

const port = Number(readFlag(process.argv.slice(2), 'port') ?? 4020);
const origin = `http://127.0.0.1:${port}`;
let variant: Variant = 'ok';

const STRUCTURED_DATA =
  '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Dentist","name":"Fixture Dental Studio"}</script>';

function homePage(withMarkup: boolean): string {
  return `<!doctype html><html lang="en"><head><title>Fixture Dental Studio</title><meta name="description" content="A fictional dental studio used for testing.">${withMarkup ? STRUCTURED_DATA : ''}</head><body><h1>Fixture Dental Studio</h1><p>Family dentistry in an imaginary town.</p><a href="/services">Services</a> <a href="${DIRECTORY_PROFILE_URL}">Our profile on Doc.ua</a></body></html>`;
}

function robotsTxt(): string {
  const blocked =
    variant === 'robots-block'
      ? 'User-agent: OAI-SearchBot\nDisallow: /\n\nUser-agent: PerplexityBot\nDisallow: /\n\n'
      : '';
  return `${blocked}User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`;
}

function pageFor(pathname: string): { type: string; body: string } | undefined {
  switch (pathname) {
    case '/':
      return { type: 'text/html; charset=utf-8', body: homePage(variant !== 'no-markup') };
    case '/services':
      return {
        type: 'text/html; charset=utf-8',
        body: '<!doctype html><html lang="en"><head><title>Services</title></head><body><h1>Services</h1><ul><li>Cleaning</li><li>Whitening</li></ul></body></html>',
      };
    case '/robots.txt':
      return { type: 'text/plain', body: robotsTxt() };
    case '/sitemap.xml':
      return {
        type: 'application/xml',
        body: `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${origin}/</loc></url><url><loc>${origin}/services</loc></url></urlset>`,
      };
    case '/llms.txt':
      return variant === 'no-llms'
        ? undefined
        : {
            type: 'text/plain; charset=utf-8',
            body: '# Fixture Dental Studio\n\n> A fictional clinic.\n',
          };
    default:
      return undefined;
  }
}

function isVariant(value: string): value is Variant {
  return (VARIANTS as readonly string[]).includes(value);
}

/** Switches the variant; only from loopback, and only to a known one. */
function switchVariant(request: IncomingMessage, response: ServerResponse): void {
  if (!LOOPBACK_PEERS.includes(request.socket.remoteAddress ?? '')) {
    response.writeHead(403, { 'content-type': 'text/plain' });
    response.end('loopback only');
    return;
  }
  let body = '';
  request.setEncoding('utf8');
  request.on('data', (chunk: string) => {
    body = `${body}${chunk}`.slice(0, MAX_VARIANT_BODY);
  });
  request.on('end', () => {
    const next = body.trim();
    if (!isVariant(next)) {
      response.writeHead(400, { 'content-type': 'text/plain' });
      response.end(`unknown variant; one of ${VARIANTS.join(', ')}\n`);
      return;
    }
    variant = next;
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.end(`variant ${variant}\n`);
  });
}

function answer(response: ServerResponse, pathname: string): void {
  if (variant === 'down') {
    response.writeHead(503, { 'content-type': 'text/plain' });
    response.end('service unavailable');
    return;
  }
  if (variant === 'blocked-403') {
    response.writeHead(403, { 'content-type': 'text/html' });
    response.end('<!doctype html><title>Forbidden</title><h1>Access denied</h1>');
    return;
  }
  const page = pageFor(pathname);
  if (page === undefined) {
    response.writeHead(404, { 'content-type': 'text/plain' });
    response.end('not found');
    return;
  }
  response.writeHead(200, { 'content-type': page.type });
  response.end(page.body);
}

createServer((request, response) => {
  const { pathname } = new URL(request.url ?? '/', origin);
  if (pathname === '/__variant' && request.method === 'POST') {
    switchVariant(request, response);
    return;
  }
  if (variant === 'slow' && pathname === '/') {
    setTimeout(() => answer(response, pathname), SLOW_DELAY_MS);
    return;
  }
  answer(response, pathname);
}).listen(port, '127.0.0.1', () => {
  process.stdout.write(`fixture site listening on ${origin} (variant ${variant})\n`);
});
