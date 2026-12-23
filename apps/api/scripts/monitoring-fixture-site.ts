// A small local website for monitoring runs to read: a home page, a page with
// structured data, robots.txt and a sitemap. Nothing on it is real, and it
// listens on loopback only.
//
//   node scripts/monitoring-fixture-site.ts --port 4020

import { createServer } from 'node:http';

import { readFlag } from './qa-local-database.ts';

const port = Number(readFlag(process.argv.slice(2), 'port') ?? 4020);
const origin = `http://127.0.0.1:${port}`;

const pages: Readonly<Record<string, { type: string; body: string }>> = {
  '/': {
    type: 'text/html; charset=utf-8',
    body: `<!doctype html><html lang="en"><head><title>Fixture Dental Studio</title><meta name="description" content="A fictional dental studio used for testing."><script type="application/ld+json">{"@context":"https://schema.org","@type":"Dentist","name":"Fixture Dental Studio"}</script></head><body><h1>Fixture Dental Studio</h1><p>Family dentistry in an imaginary town.</p><a href="/services">Services</a></body></html>`,
  },
  '/services': {
    type: 'text/html; charset=utf-8',
    body: '<!doctype html><html lang="en"><head><title>Services</title></head><body><h1>Services</h1><ul><li>Cleaning</li><li>Whitening</li></ul></body></html>',
  },
  '/robots.txt': {
    type: 'text/plain',
    body: `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`,
  },
  '/sitemap.xml': {
    type: 'application/xml',
    body: `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${origin}/</loc></url><url><loc>${origin}/services</loc></url></urlset>`,
  },
};

createServer((request, response) => {
  const page = pages[new URL(request.url ?? '/', origin).pathname];
  if (page === undefined) {
    response.writeHead(404, { 'content-type': 'text/plain' });
    response.end('not found');
    return;
  }
  response.writeHead(200, { 'content-type': page.type });
  response.end(page.body);
}).listen(port, '127.0.0.1', () => {
  process.stdout.write(`fixture site listening on ${origin}\n`);
});
