// What one raw href points at: a social profile, a post, a share button, a bare
// network root, a messenger chat or a link hub. Pure string work on the href —
// no page context — so the SEO-SOCIAL-002 rule and the facts block agree on
// what "a link to your Instagram" means.

import type { MessengerName, SocialNetwork } from './types.js';

/**
 * `other` covers network pages that are none of the four kinds the report talks
 * about (a login page, a search page). It never counts as a profile and never
 * fires SEO-SOCIAL-002.
 */
export type SocialLinkKind = 'profile' | 'content' | 'share' | 'root-or-placeholder' | 'other';

export type LinkClass =
  | { readonly type: 'social'; readonly network: SocialNetwork; readonly kind: SocialLinkKind }
  | { readonly type: 'messenger'; readonly messenger: MessengerName }
  /** A messenger "send this to a friend" intent: neither a chat nor a profile. */
  | { readonly type: 'messenger-share' }
  | { readonly type: 'hub' }
  | { readonly type: 'other' };

const OTHER: LinkClass = { type: 'other' };

const HOST_NETWORKS: Readonly<Record<string, SocialNetwork>> = {
  'instagram.com': 'instagram',
  'instagr.am': 'instagram',
  'facebook.com': 'facebook',
  'fb.com': 'facebook',
  'fb.me': 'facebook',
  'tiktok.com': 'tiktok',
  'youtube.com': 'youtube',
  'youtu.be': 'youtube',
  'linkedin.com': 'linkedin',
  'twitter.com': 'x',
  'x.com': 'x',
  'pinterest.com': 'pinterest',
  'pin.it': 'pinterest',
  'threads.net': 'threads',
  'threads.com': 'threads',
  't.me': 'telegram',
  'telegram.me': 'telegram',
  'telegram.dog': 'telegram',
};

const HUB_HOSTS = new Set(['linktr.ee', 'taplink.cc', 'taplink.at', 'bio.link', 'msng.link']);

/** Handles that site builders and themes ship as demo links. */
const PLACEHOLDER_HANDLES = new Set([
  'wix',
  'wixcom',
  'wix.com',
  'username',
  'yourusername',
  'your_username',
  'yourpage',
  'your-page',
  'yourprofile',
  'yourname',
  'squarespace',
  'tildapublishing',
  'shopify',
  'wordpress',
]);

/** Hostname with the mobile/web/country prefixes the networks serve the same pages under. */
function baseHost(hostname: string): string {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  // `uk-ua.facebook.com` and `ru-ru.facebook.com` are Facebook's locale hosts.
  const stripped = host.replace(/^(?:www|m|mobile|web|business|[a-z]{2}(?:-[a-z]{2})?)\./, '');
  if (/(?:^|\.)pinterest\.[a-z.]+$/.test(host)) return 'pinterest.com';
  return HOST_NETWORKS[stripped] !== undefined || HUB_HOSTS.has(stripped) ? stripped : host;
}

/** Path segments; the old `twitter.com/#!/shop` form carries its path in the hash. */
function segmentsOf(url: URL): readonly string[] {
  const path = url.hash.startsWith('#!/') ? url.hash.slice(2) : url.pathname;
  return path
    .split('/')
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        // A malformed escape is still a path segment; compare it as written.
        return segment;
      }
    })
    .filter((segment) => segment !== '');
}

/**
 * Only the bare front page. A two-letter path is not a locale on these networks:
 * `x.com/hm` and `instagram.com/ua` are real accounts.
 */
function isRoot(segments: readonly string[]): boolean {
  return segments.length === 0;
}

function isPlaceholder(handle: string | undefined): boolean {
  return handle !== undefined && PLACEHOLDER_HANDLES.has(handle.replace(/^@/, '').toLowerCase());
}

type PathClassifier = (segments: readonly string[], url: URL) => SocialLinkKind;

const INSTAGRAM_CONTENT = new Set(['p', 'reel', 'reels', 'tv', 'stories']);

const classifyInstagram: PathClassifier = (segments) => {
  const [first = ''] = segments;
  // `/shop/p/XYZ/` is a post too: Instagram accepts the handle before it.
  if (segments.some((segment) => INSTAGRAM_CONTENT.has(segment.toLowerCase()))) return 'content';
  if (
    ['explore', 'accounts', 'about', 'legal', 'direct', 'developer'].includes(first.toLowerCase())
  )
    return 'other';
  return 'profile';
};

const FACEBOOK_SHARE = /^(?:sharer|sharer\.php|share\.php|dialog|plugins)$/i;
const FACEBOOK_CONTENT =
  /^(?:watch|photo\.php|photo|permalink\.php|story\.php|events|reel|video\.php)$/i;
const FACEBOOK_OTHER =
  /^(?:login|login\.php|home\.php|help|policies|privacy|business|ads|legal|terms|recover|signup|r\.php|tr|hashtag|search|marketplace|gaming)$/i;

const classifyFacebook: PathClassifier = (allSegments, url) => {
  // Graph API addresses carry a version first: `/v17.0/dialog/oauth`.
  const segments = /^v\d+\.\d+$/i.test(allSegments[0] ?? '') ? allSegments.slice(1) : allSegments;
  const [first = '', second] = segments;
  if (segments.some((segment) => FACEBOOK_SHARE.test(segment))) return 'share';
  if (first.toLowerCase() === 'profile.php')
    return url.searchParams.get('id') ? 'profile' : 'root-or-placeholder';
  // `/p/Name-1000…/` is Facebook's own profile address, not a post.
  if (['p', 'people', 'pages', 'groups'].includes(first.toLowerCase()))
    return second === undefined ? 'other' : 'profile';
  if (FACEBOOK_CONTENT.test(first)) return 'content';
  if (FACEBOOK_OTHER.test(first)) return 'other';
  if (segments.some((segment) => /^(?:posts|photos|videos|reels)$/i.test(segment)))
    return 'content';
  return 'profile';
};

const classifyTiktok: PathClassifier = (segments) => {
  const [first = ''] = segments;
  if (first.toLowerCase() === 'embed') return 'content';
  if (first.toLowerCase() === 'share') return 'share';
  if (first.startsWith('@')) return segments.length > 1 ? 'content' : 'profile';
  return 'other';
};

const classifyYoutube: PathClassifier = (segments, url) => {
  if (url.hostname.toLowerCase().endsWith('youtu.be')) return 'content';
  const [first = ''] = segments;
  const lower = first.toLowerCase();
  if (['watch', 'shorts', 'embed', 'playlist', 'live', 'v'].includes(lower)) return 'content';
  if (['channel', 'c', 'user'].includes(lower)) return segments.length > 1 ? 'profile' : 'other';
  if (first.startsWith('@')) return 'profile';
  if (
    ['results', 'feed', 'premium', 'about', 'account', 'redirect', 't', 'hashtag'].includes(lower)
  )
    return 'other';
  return 'profile';
};

const classifyLinkedin: PathClassifier = (segments) => {
  const [first = ''] = segments;
  const lower = first.toLowerCase();
  if (['sharearticle', 'sharing', 'cws'].includes(lower)) return 'share';
  if (['company', 'in', 'school', 'showcase'].includes(lower))
    return segments.length > 1 ? 'profile' : 'other';
  if (['feed', 'posts', 'pulse', 'events'].includes(lower)) return 'content';
  return 'other';
};

const X_OTHER = /^(?:home|explore|search|login|hashtag|i|settings|tos|privacy|signup)$/i;

const classifyX: PathClassifier = (segments) => {
  const [first = ''] = segments;
  if (/^(?:intent|share)$/i.test(first)) return 'share';
  if (X_OTHER.test(first)) return 'other';
  return segments.length > 1 && segments[1]?.toLowerCase() === 'status' ? 'content' : 'profile';
};

const classifyPinterest: PathClassifier = (segments, url) => {
  if (url.hostname.toLowerCase() === 'pin.it') return 'content';
  const [first = '', second = ''] = segments;
  if (first.toLowerCase() === 'pin') return second.toLowerCase() === 'create' ? 'share' : 'content';
  if (['search', 'ideas', 'today', 'business', 'login'].includes(first.toLowerCase()))
    return 'other';
  return 'profile';
};

const classifyThreads: PathClassifier = (segments) => {
  const [first = ''] = segments;
  if (first.toLowerCase() === 'intent') return 'share';
  if (first.startsWith('@')) return segments.length > 1 ? 'content' : 'profile';
  return 'other';
};

const PATH_CLASSIFIERS: Readonly<Record<Exclude<SocialNetwork, 'telegram'>, PathClassifier>> = {
  instagram: classifyInstagram,
  facebook: classifyFacebook,
  tiktok: classifyTiktok,
  youtube: classifyYoutube,
  linkedin: classifyLinkedin,
  x: classifyX,
  pinterest: classifyPinterest,
  threads: classifyThreads,
};

/** The profile handle a placeholder check looks at: last segment for `/user/wix`, `/@wix`. */
function handleOf(segments: readonly string[]): string | undefined {
  return segments.length <= 2 ? segments[segments.length - 1] : undefined;
}

function classifySocial(network: Exclude<SocialNetwork, 'telegram'>, url: URL): LinkClass {
  const segments = segmentsOf(url);
  if (isRoot(segments)) return { type: 'social', network, kind: 'root-or-placeholder' };
  const kind = PATH_CLASSIFIERS[network](segments, url);
  if (kind === 'profile' && isPlaceholder(handleOf(segments)))
    return { type: 'social', network, kind: 'root-or-placeholder' };
  return { type: 'social', network, kind };
}

/**
 * `t.me/+380…` and bot names (`shop_bot`, `bot`) are chats. Other names are a
 * channel, a group or a person: classed as a profile here, and also counted as
 * a chat by the messenger fact, because the link opens a conversation either way.
 */
function classifyTelegram(url: URL): LinkClass {
  const segments = segmentsOf(url);
  const [first = ''] = segments;
  if (isRoot(segments)) return { type: 'social', network: 'telegram', kind: 'root-or-placeholder' };
  if (first.toLowerCase() === 'share')
    return { type: 'social', network: 'telegram', kind: 'share' };
  // Sticker packs, Instant View pages and proxy settings: neither a channel nor a chat.
  if (['addstickers', 'addemoji', 'iv', 'proxy', 'socks'].includes(first.toLowerCase()))
    return { type: 'social', network: 'telegram', kind: 'other' };
  if (/^\+\d{7,15}$/.test(first) || /(?:_|^)bot$/i.test(first))
    return { type: 'messenger', messenger: 'telegram' };
  if (segments.length > 1 && /^\d+$/.test(segments[1] ?? ''))
    return { type: 'social', network: 'telegram', kind: 'content' };
  if (isPlaceholder(first))
    return { type: 'social', network: 'telegram', kind: 'root-or-placeholder' };
  return { type: 'social', network: 'telegram', kind: 'profile' };
}

function classifyWhatsapp(url: URL, host: string): LinkClass {
  const segments = segmentsOf(url);
  const phone =
    host === 'wa.me' ? (segments[0] ?? '') : (url.searchParams.get('phone') ?? '').trim();
  // Group invites, business short links (`wa.me/message/…`) and QR links open a chat.
  const chatPath =
    (host === 'chat.whatsapp.com' && segments.length > 0) ||
    (host === 'wa.me' &&
      ['message', 'qr'].includes(segments[0]?.toLowerCase() ?? '') &&
      segments.length > 1);
  if (chatPath) return { type: 'messenger', messenger: 'whatsapp' };
  return /^\+?\d{7,15}$/.test(phone.replace(/[\s-]/g, ''))
    ? { type: 'messenger', messenger: 'whatsapp' }
    : { type: 'messenger-share' };
}

/** Custom schemes: `tg://`, `viber://`, `whatsapp://`. */
function classifyScheme(href: string): LinkClass | null {
  const match = /^(tg|viber|whatsapp):\/*([^?#/]*)(.*)$/i.exec(href.trim());
  if (match === null) return null;
  const scheme = (match[1] ?? '').toLowerCase();
  const action = (match[2] ?? '').toLowerCase();
  if (scheme === 'tg')
    return action === 'msg_url' || action === 'share'
      ? { type: 'messenger-share' }
      : { type: 'messenger', messenger: 'telegram' };
  if (scheme === 'viber')
    return action === 'forward'
      ? { type: 'messenger-share' }
      : { type: 'messenger', messenger: 'viber' };
  return /phone=\+?\d{7,}/i.test(match[3] ?? '')
    ? { type: 'messenger', messenger: 'whatsapp' }
    : { type: 'messenger-share' };
}

/**
 * A cheap pre-check on the raw href before parsing it: could it be a network,
 * hub or messenger link at all? A catalog page's product links are not, and
 * parsing every one of them is most of the cost of reading a page.
 */
const CHANNEL_HINT =
  /^(?:tg|viber|whatsapp):|instagr|facebook|fb\.(?:com|me)|tiktok|youtu|linkedin|twitter|x\.com|pinterest|pin\.it|threads\.|t\.me|telegram\.|wa\.me|wa\.link|whatsapp|viber|vb\.me|m\.me|messenger\.com|ig\.me|linktr\.ee|taplink|bio\.link|msng\.link/i;

export function mayBeOffSiteChannel(href: string): boolean {
  return CHANNEL_HINT.test(href);
}

/** Parses an href against the page it was on; null for anything that is not a URL. */
export function resolveHref(href: string, pageUrl: string): URL | null {
  try {
    return new URL(href.trim(), pageUrl);
  } catch {
    // An unparsable href links nowhere; the caller skips it.
    return null;
  }
}

const WHATSAPP_HOSTS = new Set([
  'wa.me',
  'api.whatsapp.com',
  'web.whatsapp.com',
  'chat.whatsapp.com',
]);

/** Chat links on hosts that are not a network's profile site, or chat paths on one that is. */
function classifyChatHost(url: URL, rawHost: string, host: string): LinkClass | null {
  const segments = segmentsOf(url);
  const first = segments[0]?.toLowerCase() ?? '';
  if (WHATSAPP_HOSTS.has(rawHost)) return classifyWhatsapp(url, rawHost);
  if (rawHost === 'm.me' || (rawHost === 'messenger.com' && first === 't'))
    return { type: 'messenger', messenger: 'messenger' };
  if (host === 'facebook.com' && first === 'messages' && segments[1]?.toLowerCase() === 't')
    return { type: 'messenger', messenger: 'messenger' };
  if (rawHost === 'ig.me' && first === 'm' && segments.length > 1)
    return { type: 'messenger', messenger: 'instagram' };
  if (rawHost === 'invite.viber.com' || rawHost === 'viber.click' || rawHost === 'vb.me')
    return segments.length > 0 || url.search !== ''
      ? { type: 'messenger', messenger: 'viber' }
      : null;
  if (rawHost === 'wa.link' && segments.length > 0)
    return { type: 'messenger', messenger: 'whatsapp' };
  if (rawHost === 'msng.link') return msngLink(url);
  return null;
}

/** msng.link's short codes for the chat a link opens: `?380…=vi` opens Viber. */
const MSNG_CODES: Readonly<Record<string, MessengerName>> = {
  vi: 'viber',
  wa: 'whatsapp',
  tg: 'telegram',
  fm: 'messenger',
};

/** Query keys that are tracking, never a msng.link contact. */
const TRACKING_KEY = /^(?:utm_|fbclid$|gclid$|yclid$|_ga$)/i;
/** A msng.link contact key: a phone number or a handle. */
const MSNG_CONTACT_KEY = /^[+\w.@-]+$/u;

/**
 * A msng.link address names its messenger as `<number or handle>=<code>`;
 * `?380…=vi` opens Viber. Tracking keys are ignored, so `?utm_source=vi` is
 * not a Viber chat. Anything else is a link hub.
 */
function msngLink(url: URL): LinkClass {
  const messenger = [...url.searchParams.entries()]
    .filter(([key]) => !TRACKING_KEY.test(key) && MSNG_CONTACT_KEY.test(key))
    .map(([, value]) => value.toLowerCase())
    .map((code) => (Object.hasOwn(MSNG_CODES, code) ? MSNG_CODES[code] : undefined))
    .find((name): name is MessengerName => name !== undefined);
  return messenger === undefined ? { type: 'hub' } : { type: 'messenger', messenger };
}

export function classifyLink(href: string, pageUrl: string): LinkClass {
  const scheme = classifyScheme(href);
  if (scheme !== null) return scheme;
  const url = resolveHref(href, pageUrl);
  if (url === null || (url.protocol !== 'http:' && url.protocol !== 'https:')) return OTHER;
  const rawHost = url.hostname.toLowerCase().replace(/^www\./, '');
  const host = baseHost(url.hostname);
  const chat = classifyChatHost(url, rawHost, host);
  if (chat !== null) return chat;
  if (HUB_HOSTS.has(host)) return { type: 'hub' };
  const network = HOST_NETWORKS[host];
  if (network === undefined) return OTHER;
  return network === 'telegram' ? classifyTelegram(url) : classifySocial(network, url);
}

export const SOCIAL_NETWORK_NAMES: Readonly<Record<SocialNetwork, string>> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  youtube: 'YouTube',
  linkedin: 'LinkedIn',
  x: 'X (Twitter)',
  pinterest: 'Pinterest',
  threads: 'Threads',
  telegram: 'Telegram',
};
