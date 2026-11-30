// One key per profile, whatever the link spells, so `/shop`, `/shop/about`,
// `www.` and `m.` hosts, `http:` and tracking queries name one profile.

import { resolveHref } from './link-classifier.js';
import type { SocialNetwork } from './types.js';

/** The path segments that name the profile on each network, lower-cased. */
function handleOf(network: SocialNetwork, segments: readonly string[]): readonly string[] {
  const [first = '', second = '', third = ''] = segments;
  switch (network) {
    case 'facebook':
      // `/pages/category/<cat>/<name-id>` names the page by its last segment,
      // `/pages/<name>/<id>` by its id; `/people/<name>/<id>` keeps both.
      if (first === 'pages' && second === 'category') return segments.slice(3, 4);
      if (first === 'pages') return third === '' ? [second] : [third];
      if (first === 'people') return segments.slice(0, 3);
      return first === 'p' || first === 'groups' ? segments.slice(0, 2) : [first];
    case 'instagram':
      // `/_u/<handle>` opens the app on the same profile.
      return first === '_u' ? [second] : [first];
    case 'youtube':
      return ['channel', 'c', 'user'].includes(first) ? segments.slice(0, 2) : [first];
    case 'linkedin':
      return ['company', 'in', 'school', 'showcase'].includes(first)
        ? segments.slice(0, 2)
        : [first];
    case 'telegram':
      // `/joinchat/<code>` is one group per code; `/s/<name>` is the channel's web view.
      if (first === 'joinchat') return segments.slice(0, 2);
      return first === 's' ? [second] : [first];
    default:
      return [first];
  }
}

/**
 * The network plus the segments that name the profile (`/shop`, `/@shop`,
 * `/company/shop`, `/people/<name>/<id>`). Scheme, `www.`, `m.` and locale
 * subdomains, sub-pages (`/shop/about`, `/@shop/videos`) and the query are
 * ignored, except Facebook's `profile.php?id=`.
 */
export function profileKey(network: SocialNetwork, href: string): string {
  const url = resolveHref(href, 'https://profile.invalid/');
  if (url === null) return `${network}:${href.toLowerCase()}`;
  const segments = (url.hash.startsWith('#!/') ? url.hash.slice(2) : url.pathname)
    .toLowerCase()
    .split('/')
    .filter((segment) => segment !== '');
  const handle = handleOf(network, segments).join('/');
  const id = network === 'facebook' && handle === 'profile.php' ? url.searchParams.get('id') : null;
  return `${network}:/${handle}${id === null ? '' : `?id=${id}`}`;
}
