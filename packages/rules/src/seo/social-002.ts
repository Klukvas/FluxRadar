// SEO-SOCIAL-002: a social icon in the site chrome that leads to the network's
// front page or a site builder's demo account (facebook.com/wix) instead of the
// business's own profile. One finding per page and network; the fingerprint
// carries the network name only, never the href, so editing a placeholder URL
// into another placeholder does not open a new issue.

import type { PageSnapshot } from '@fluxradar/crawler';

import { requireDescriptor } from '../engine/descriptor.js';
import { pageFinding } from '../engine/finding.js';
import type { PageRule, RuleFinding, SiteContext } from '../engine/types.js';
import { findingMessage } from '../messages/index.js';
import { resolveHref, SOCIAL_NETWORK_NAMES } from '../shared/business-signals/link-classifier.js';
import {
  hasPageChromeEvidence,
  sitePages,
  type PageAnchor,
  type SitePages,
} from '../shared/business-signals/site-pages.js';
import type { SocialNetwork } from '../shared/business-signals/types.js';

const descriptor = requireDescriptor('SEO-SOCIAL-002');

interface PlaceholderLink {
  readonly network: SocialNetwork;
  readonly href: string;
}

const anchorsByPage = new WeakMap<SitePages, ReadonlyMap<PageSnapshot, readonly PageAnchor[]>>();

/**
 * Chrome anchors grouped by page, built once per crawl. Only per-page evidence
 * (landmark, contact page, icon row) counts here, never the crawl-wide repeat
 * rule: a finding must stand or fall with its own page's snapshot, or a later
 * scan with a different page mix could "resolve" it without any fix.
 */
function pageChromeAnchors(site: SitePages): ReadonlyMap<PageSnapshot, readonly PageAnchor[]> {
  const cached = anchorsByPage.get(site);
  if (cached !== undefined) return cached;
  const grouped = new Map<PageSnapshot, PageAnchor[]>();
  for (const anchor of site.channels) {
    if (!hasPageChromeEvidence(anchor, site)) continue;
    const list = grouped.get(anchor.page);
    if (list === undefined) grouped.set(anchor.page, [anchor]);
    else list.push(anchor); // a local index under construction, never shared before return
  }
  anchorsByPage.set(site, grouped);
  return grouped;
}

function placeholderLinks(page: PageSnapshot, ctx: SiteContext): readonly PlaceholderLink[] {
  const links = (pageChromeAnchors(sitePages(ctx)).get(page) ?? []).flatMap(
    (anchor): PlaceholderLink[] => {
      const { link } = anchor;
      if (link.type !== 'social' || link.kind !== 'root-or-placeholder') return [];
      const href = resolveHref(anchor.href, page.finalUrl)?.href ?? anchor.href;
      return [{ network: link.network, href }];
    },
  );
  return links.filter(
    (link, index) => links.findIndex((other) => other.network === link.network) === index,
  );
}

export const seoSocial002PlaceholderProfile: PageRule = {
  kind: 'page',
  descriptor,
  isApplicable: (page, ctx) => sitePages(ctx).isRead(page),
  evaluatePage(page: PageSnapshot, ctx: SiteContext): readonly RuleFinding[] {
    return placeholderLinks(page, ctx).map((link) =>
      pageFinding(descriptor, page, {
        evidenceType: 'dom',
        parameter: link.network,
        evidence: findingMessage('seo-social-002.evidence', {
          network: SOCIAL_NETWORK_NAMES[link.network],
          href: link.href,
        }),
        recommendation: findingMessage('seo-social-002.recommendation', {
          network: SOCIAL_NETWORK_NAMES[link.network],
        }),
      }),
    );
  },
};
