// Reading "what a customer can find on your site" from the SEO section's stored
// metadata (`businessSignals`, written by packages/rules businessSignalsOf).
//
// The same rule as every reader in module-metadata.ts: the row may predate the
// field or be malformed, so everything narrows from `unknown` and answers null
// or drops the entry rather than throwing. A link is kept as a link only when it
// is http(s); anything else is shown as text, never put into an href.

import { asRecord, isCount } from './module-metadata';

type Metadata = Readonly<Record<string, unknown>> | undefined;

export type FactKey = 'socialProfiles' | 'messengers' | 'contactChannels' | 'hours';

export const FACT_KEYS: readonly FactKey[] = [
  'socialProfiles',
  'messengers',
  'contactChannels',
  'hours',
];

export interface SignalItem {
  /** Network, messenger, channel or hours source, as the scan named it. */
  readonly kind: string;
  /** Where the link leads; null when there is none or it is not an http(s) address. */
  readonly url: string | null;
  /** The page it was found on; null when it is not an http(s) address. */
  readonly pageUrl: string | null;
  readonly detail: string | null;
}

export type SignalFact =
  | { readonly status: 'found'; readonly items: readonly SignalItem[] }
  | { readonly status: 'not-found' }
  | { readonly status: 'not-checked'; readonly reason: string };

export type BlogSignal =
  | {
      readonly status: 'on-site';
      readonly listingUrl: string | null;
      readonly articleCount: number;
      readonly newestDate: string | null;
    }
  | { readonly status: 'external'; readonly url: string | null; readonly pageUrl: string | null }
  | { readonly status: 'not-found' }
  | { readonly status: 'not-checked'; readonly reason: string };

export interface BusinessSignalsView {
  readonly pagesRead: number;
  readonly facts: Readonly<Record<FactKey, SignalFact>>;
  readonly socialHubs: readonly SignalItem[];
  readonly blog: BlogSignal;
}

/** Bounds what a stored row can make the report draw. */
const MAX_ITEMS = 10;
const ITEM_KIND_FIELDS = ['network', 'messenger', 'channel', 'source'] as const;

function webUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    // Not an absolute URL: shown as nothing rather than as a broken link.
    return null;
  }
}

function itemOf(value: unknown): SignalItem | null {
  const record = asRecord(value);
  if (record === null) return null;
  const kind = ITEM_KIND_FIELDS.map((field) => record[field]).find(
    (candidate): candidate is string => typeof candidate === 'string' && candidate !== '',
  );
  if (kind === undefined) return null;
  return {
    kind,
    url: webUrl(record.url),
    pageUrl: webUrl(record.pageUrl),
    detail: typeof record.detail === 'string' ? record.detail : null,
  };
}

function itemsOf(value: unknown): readonly SignalItem[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, MAX_ITEMS)
    .map(itemOf)
    .filter((item): item is SignalItem => item !== null);
}

function factOf(value: unknown): SignalFact | null {
  const record = asRecord(value);
  if (record?.status === 'found') {
    const items = itemsOf(record.items);
    return items.length === 0 ? null : { status: 'found', items };
  }
  if (record?.status === 'not-found') return { status: 'not-found' };
  if (record?.status === 'not-checked')
    return {
      status: 'not-checked',
      reason: typeof record.reason === 'string' ? record.reason : 'unknown',
    };
  return null;
}

function blogOf(value: unknown): BlogSignal | null {
  const record = asRecord(value);
  if (record?.status === 'on-site' && isCount(record.articleCount)) {
    const date = typeof record.newestDate === 'string' ? record.newestDate : '';
    return {
      status: 'on-site',
      listingUrl: webUrl(record.listingUrl),
      articleCount: record.articleCount,
      newestDate: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
    };
  }
  if (record?.status === 'external')
    return { status: 'external', url: webUrl(record.url), pageUrl: webUrl(record.pageUrl) };
  const fact = factOf(value);
  return fact === null || fact.status === 'found' ? null : fact;
}

/** The facts block, or null for a scan recorded before it existed or a row it cannot read. */
export function businessSignalsOf(metadata: Metadata): BusinessSignalsView | null {
  const record = asRecord(metadata?.businessSignals);
  if (record === null || !isCount(record.pagesRead)) return null;
  const entries = FACT_KEYS.map((key) => [key, factOf(record[key])] as const);
  const blog = blogOf(record.blog);
  if (blog === null || entries.some(([, fact]) => fact === null)) return null;
  return {
    pagesRead: record.pagesRead,
    facts: Object.fromEntries(entries) as Record<FactKey, SignalFact>,
    socialHubs: itemsOf(
      Array.isArray(record.socialHubs)
        ? record.socialHubs.map((hub: unknown) => ({ ...asRecord(hub), source: 'hub' }))
        : [],
    ),
    blog,
  };
}
