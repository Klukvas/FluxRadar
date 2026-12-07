/** Fixed public link labels only. Never forward arbitrary campaign strings or persist them. */
export const APPROVED_CAMPAIGN_PAIRS = {
  instagram: ['social'],
  // Organic is the link in a profile or an answer; cpc is the Search campaign.
  google: ['organic', 'cpc'],
  bing: ['organic'],
  // Referral is a link in an answer; paid is the OpenAI Ads campaign, whose
  // landing URL Ads Manager tags utm_source=chatgpt&utm_medium=paid.
  chatgpt: ['referral', 'paid'],
  perplexity: ['referral'],
  claude: ['referral'],
  newsletter: ['email'],
  // Cold outreach sent from Instantly; the links carry utm_source=email.
  email: ['outreach'],
} as const satisfies Record<string, readonly string[]>;

type ApprovedSource = keyof typeof APPROVED_CAMPAIGN_PAIRS;

/** Google Ads click ids are URL-safe tokens; anything else is not one of ours. */
const GOOGLE_CLICK_ID = /^[A-Za-z0-9_-]{1,200}$/;

function approvedMedia(source: string): readonly string[] | null {
  return Object.hasOwn(APPROVED_CAMPAIGN_PAIRS, source)
    ? APPROVED_CAMPAIGN_PAIRS[source as ApprovedSource]
    : null;
}

export function approvedAttribution(
  search: string,
): { readonly campaign_source: string; readonly campaign_medium: string } | null {
  const params = new URLSearchParams(search);
  const sources = params.getAll('utm_source');
  const media = params.getAll('utm_medium');
  if (sources.length !== 1) return null;
  if (sources[0] === 'chatgpt.com') {
    return media.length === 0 || (media.length === 1 && media[0] === 'referral')
      ? { campaign_source: 'chatgpt', campaign_medium: 'referral' }
      : null;
  }
  if (media.length !== 1) return null;
  const source = sources[0];
  const medium = media[0];
  if (source === undefined || medium === undefined) return null;
  const allowed = approvedMedia(source);
  return allowed !== null && allowed.includes(medium)
    ? { campaign_source: source, campaign_medium: medium }
    : null;
}

/**
 * The Google Ads click id, and nothing else a query may hold. GA4 reads it from
 * the landing page_location to tell an ad click from an organic visit; without
 * it the campaign a visit came from, and every sign-up or purchase behind it,
 * is invisible to Ads. One well-formed value or nothing: a second `gclid`, a
 * longer token or any other character is a query we do not recognise.
 */
export function approvedClickId(search: string): string | null {
  const ids = new URLSearchParams(search).getAll('gclid');
  if (ids.length !== 1) return null;
  const id = ids[0];
  return id !== undefined && GOOGLE_CLICK_ID.test(id) ? id : null;
}

/**
 * OpenAI Ads click ids are opaque: OpenAI documents no alphabet, only that the
 * value is passed back unmodified. So the rule is the widest one that is still
 * a token — printable ASCII without whitespace, at most 512 characters — and
 * refuses only what no identifier would contain (spaces, control characters,
 * non-ASCII) or a length nothing needs. It must stay word for word the API's
 * rule (apps/api/src/billing/openai-ads/oppref.ts); a test there reads this
 * line and compares.
 */
const OPENAI_CLICK_ID = /^[\x21-\x7E]{1,512}$/;

/** The click id rule, re-checked wherever a stored copy is read back. */
export function isOpenAiClickId(value: unknown): value is string {
  return typeof value === 'string' && OPENAI_CLICK_ID.test(value);
}

/** A percent-decoded query part; null when its escapes are malformed. */
function percentDecoded(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/**
 * The OpenAI Ads click id (`oppref`) an ad in ChatGPT adds to its landing
 * address, and nothing else a query may hold. Same shape of rule as
 * `approvedClickId`: exactly one well-formed value or nothing. It is never part
 * of an analytics hit — it travels only with a paid checkout, to the API, which
 * reports the order to OpenAI (chatgpt-ad-click.ts).
 *
 * The query is read raw rather than through URLSearchParams, which turns a
 * literal `+` into a space: an opaque value has to come back exactly as OpenAI
 * wrote it. Only percent-escapes are decoded, and a malformed one is refused.
 */
export function approvedOpenAiClickId(search: string): string | null {
  const query = search.startsWith('?') ? search.slice(1) : search;
  const values = query
    .split('&')
    .map((segment) => {
      const separator = segment.indexOf('=');
      return separator === -1
        ? { key: segment, value: '' }
        : { key: segment.slice(0, separator), value: segment.slice(separator + 1) };
    })
    .filter(({ key }) => percentDecoded(key) === 'oppref')
    .map(({ value }) => value);
  if (values.length !== 1) return null;
  const id = percentDecoded(values[0] ?? '');
  return isOpenAiClickId(id) ? id : null;
}
