// A local homepage fixture keeps prospect checks independent of network and DNS.

import type { CrawlFetcher } from '@fluxradar/crawler';

/** Serves the homepage and leaves optional site resources absent. */
export const prospectHomepage: CrawlFetcher = async (url) => ({
  finalUrl: url,
  status: new URL(url).pathname === '/' ? 200 : 404,
  headers: { 'content-type': 'text/html' },
  redirectChain: [],
  timingMs: 1,
  truncated: false,
  body: '<html lang="en"><title>Bike repair</title><body>We repair bicycles in Kyiv.</body></html>',
});
