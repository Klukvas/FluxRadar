// Social profiles, link hubs and messenger chats the site links to.

import { networksLinkedTwice, profilesByNetwork, trustedWidgets } from './attribution.js';
import { resolveHref } from './link-classifier.js';
import { profileKey } from './profile-key.js';
import { chromeAnchors, isPersonLink, type PageAnchor, type SitePages } from './site-pages.js';
import {
  MAX_ITEMS_PER_FACT,
  MAX_STORED_URL_CHARS,
  type MessengerItem,
  type SocialHubItem,
  type SocialProfileItem,
} from './types.js';

export interface SocialObservation {
  readonly profiles: readonly SocialProfileItem[];
  readonly hubs: readonly SocialHubItem[];
  /**
   * A profile link outside any review, team or author block that the pages
   * read do not show to be the business's own: in a page body, or one of two
   * accounts on one network on the contact page. With no profile found, that
   * is "not checked", never "not found".
   */
  readonly unattributedProfile: boolean;
  /** Chrome links and trusted homepage widget links: what the site presents as its own. */
  readonly owned: ReadonlySet<PageAnchor>;
}

/**
 * The address to store: as linked, or without its query when tracking
 * parameters make it too long. Null when even the path is too long.
 */
export function storableUrl(href: string): string | null {
  if (href.length <= MAX_STORED_URL_CHARS) return href;
  try {
    const url = new URL(href);
    const bare = `${url.origin}${url.pathname}`;
    return bare.length <= MAX_STORED_URL_CHARS ? bare : null;
  } catch {
    // Not a URL we can shorten; nothing worth storing.
    return null;
  }
}

function storedHref(anchor: PageAnchor): string | null {
  return storableUrl(resolveHref(anchor.href, anchor.page.finalUrl)?.href ?? anchor.href);
}

function urlKey(item: { readonly url: string }): string {
  return item.url.toLowerCase().replace(/\/+$/, '');
}

/** One item per distinct key — by default the URL — first page it was seen on, capped. */
function distinctBy<Item extends { readonly url: string }>(
  items: readonly Item[],
  keyOf: (item: Item) => string = urlKey,
): readonly Item[] {
  const seen = new Set<string>();
  return items
    .filter((item) => {
      const key = keyOf(item);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_ITEMS_PER_FACT);
}

/** Profile links on the pages read, developer credits excluded. */
function profileLinks(site: SitePages): readonly PageAnchor[] {
  return site.channels.filter(
    (anchor) =>
      !anchor.developerCredit && anchor.link.type === 'social' && anchor.link.kind === 'profile',
  );
}

function profileItem(anchor: PageAnchor): readonly SocialProfileItem[] {
  const url = storedHref(anchor);
  return anchor.link.type === 'social' && url !== null
    ? [{ network: anchor.link.network, url, pageUrl: anchor.page.finalUrl }]
    : [];
}

interface ChromeProfiles {
  readonly found: readonly PageAnchor[];
  /** The contact page linked two profiles on one network: whose is whose is unknown. */
  readonly ambiguous: boolean;
}

/**
 * Chrome profiles, except the contact-page body links when the contact page
 * links two profiles on one network — a manager's personal Instagram beside
 * the company's.
 */
function chromeProfiles(
  links: readonly PageAnchor[],
  chrome: ReadonlySet<PageAnchor>,
  site: SitePages,
): ChromeProfiles {
  const contactBody = links.filter(
    (anchor) => chrome.has(anchor) && !anchor.inChrome && site.isContactPage(anchor.page),
  );
  // Two profiles on one network there (a manager beside the company, or a
  // team): no contact-page body profile can be told apart, so none counts.
  const doubtful = new Set(networksLinkedTwice(contactBody).size > 0 ? contactBody : []);
  return {
    found: links.filter((anchor) => chrome.has(anchor) && !doubtful.has(anchor)),
    ambiguous: doubtful.size > 0,
  };
}

/** A link in a builder social widget on the homepage body, outside people blocks and cards. */
function inHomepageWidget(anchor: PageAnchor, site: SitePages): boolean {
  return (
    anchor.page === site.homepage &&
    anchor.widget !== null &&
    !isPersonLink(anchor) &&
    !anchor.headingsExhausted
  );
}

/**
 * A chat link that is the business's own: not a credit or a person's, and in
 * the chrome, a trusted homepage widget, on the contact page (a "write to us
 * on Viber: +380…" sentence there is the business's), or in a page body outside
 * a post and outside a sentence — a "write to us" button, not "as КМДА reports
 * in its Telegram".
 */
export function isOwnChat(
  anchor: PageAnchor,
  site: SitePages,
  owned: ReadonlySet<PageAnchor>,
): boolean {
  if (anchor.developerCredit || isPersonLink(anchor)) return false;
  if (owned.has(anchor) || site.isContactPage(anchor.page)) return true;
  // A climb that ran out may have missed a team heading above the button.
  return (
    !anchor.inArticle &&
    (!anchor.inRunningText || anchor.labelledLine) &&
    !anchor.inProse &&
    !anchor.headingsExhausted
  );
}

/**
 * A profile link not found that may still be the owner's: anything outside a
 * people block, and — since the detector can be wrong — a people-block link in
 * the chrome or on the contact page, a person card's link, any link marked a
 * person's by a heading alone, and a link whose heading climb ran out. A
 * `t.me/<name>` link already counted as the business's chat is not one: it
 * is reported under messengers.
 */
function leavesDoubt(anchor: PageAnchor, site: SitePages, owned: ReadonlySet<PageAnchor>): boolean {
  const telegram = anchor.link.type === 'social' && anchor.link.network === 'telegram';
  if (telegram && isOwnChat(anchor, site, owned)) return false;
  if (!isPersonLink(anchor) || anchor.inPersonCard || anchor.headingsExhausted) return true;
  if (anchor.inChrome || site.isContactPage(anchor.page)) return true;
  // A heading is a guess about whose link this is; only a class-labelled
  // review, team or partner block may end in a confident "not found".
  return anchor.personByHeadingOnly;
}

/**
 * The owner's own profiles and link pages.
 *
 * Found comes from the site chrome (the page's header and footer, the contact
 * page, links repeated across pages outside posts and sentences) and from a
 * builder's standard social widget on the homepage that agrees with the
 * chrome. Page bodies are not interpreted: any other profile link that may
 * still be the owner's makes the answer "not checked" rather than "not found".
 */
export function socialObservation(site: SitePages): SocialObservation {
  const links = profileLinks(site);
  const chrome = new Set(chromeAnchors(site));
  const fromChrome = chromeProfiles(links, chrome, site);
  const widgetLinks = site.channels.filter(
    (anchor) => !anchor.developerCredit && !chrome.has(anchor) && inHomepageWidget(anchor, site),
  );
  const widgets = trustedWidgets(widgetLinks, profilesByNetwork(fromChrome.found));
  const trusted = new Set(widgetLinks.filter((anchor) => widgets.has(anchor.widget ?? -1)));
  const hubs = site.channels
    .filter(
      (anchor) =>
        anchor.link.type === 'hub' &&
        !anchor.developerCredit &&
        (chrome.has(anchor) || trusted.has(anchor)),
    )
    .flatMap((anchor): SocialHubItem[] => {
      const url = storedHref(anchor);
      return url === null ? [] : [{ url, pageUrl: anchor.page.finalUrl }];
    });
  const found = [...fromChrome.found, ...links.filter((anchor) => trusted.has(anchor))];
  const foundSet = new Set(found);
  const owned = new Set([...chrome, ...trusted]);
  return {
    profiles: distinctBy(found.flatMap(profileItem), (item) => profileKey(item.network, item.url)),
    hubs: distinctBy(hubs),
    unattributedProfile:
      fromChrome.ambiguous ||
      links.some((anchor) => !foundSet.has(anchor) && leavesDoubt(anchor, site, owned)),
    owned,
  };
}

function messengerItem(anchor: PageAnchor): readonly MessengerItem[] {
  const url = storedHref(anchor);
  if (anchor.developerCredit || url === null) return [];
  const { link } = anchor;
  const item = { url, pageUrl: anchor.page.finalUrl };
  if (link.type === 'messenger') return [{ messenger: link.messenger, ...item }];
  return link.type === 'social' && link.network === 'telegram' && link.kind === 'profile'
    ? [{ messenger: 'telegram', ...item }]
    : [];
}

export interface MessengerObservation {
  readonly items: readonly MessengerItem[];
  /**
   * Chat links held back: on a person's card, in a team block, in a post or in
   * a sentence. Maybe the business's, maybe not, so they only block "not found".
   */
  readonly doubtfulChats: boolean;
}

/**
 * The business's messenger chats, credits excluded.
 *
 * Not limited to the chrome: a "write to us on Viber" button in the middle of a
 * landing page is as much a channel as one in the footer. A `t.me/<name>` link
 * counts too, whatever it is classed as: it opens a Telegram conversation. A
 * chat link in a post, in a sentence or on a team member's card is somebody
 * else's as often as not, so it is held back (isOwnChat).
 */
export function messengerObservation(
  site: SitePages,
  owned: ReadonlySet<PageAnchor>,
): MessengerObservation {
  const chats = site.channels.filter((anchor) => messengerItem(anchor).length > 0);
  const own = chats.filter((anchor) => isOwnChat(anchor, site, owned));
  const ownSet = new Set(own);
  return {
    items: distinctBy(own.flatMap(messengerItem)),
    doubtfulChats: chats.some((anchor) => !ownSet.has(anchor)),
  };
}
