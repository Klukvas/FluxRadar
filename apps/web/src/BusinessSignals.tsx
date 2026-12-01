// "What a customer can find on your site": the facts block in the SEO section.
//
// One row per fact — social profiles, messenger chats, ways to get in touch,
// opening hours, a blog — saying what the pages we read showed, with a link to
// the page each thing was found on. Nothing is drawn for a scan recorded before
// the block existed. Observations only: no row here affects a score.

import type { ReactNode } from 'react';

import { businessSignalsCopy, type BusinessSignalsCopy } from './business-signals-copy';
import {
  businessSignalsOf,
  FACT_KEYS,
  type BlogSignal,
  type FactKey,
  type SignalFact,
  type SignalItem,
} from './business-signals';
import type { Language } from './i18n';
import { formatDate } from './format-date';

type Metadata = Readonly<Record<string, unknown>> | undefined;

/** Brand names stay as the networks spell them, in every language. */
const BRAND_NAMES: ReadonlyMap<string, string> = new Map(
  Object.entries({
    instagram: 'Instagram',
    facebook: 'Facebook',
    tiktok: 'TikTok',
    youtube: 'YouTube',
    linkedin: 'LinkedIn',
    x: 'X (Twitter)',
    pinterest: 'Pinterest',
    threads: 'Threads',
    telegram: 'Telegram',
    viber: 'Viber',
    whatsapp: 'WhatsApp',
    messenger: 'Messenger',
  }),
);

/** A stored key read only as an own entry: "constructor" in a row must not reach Object's. */
function ownEntry(record: Readonly<Record<string, string>>, key: string): string | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

type RowStatus = 'found' | 'not-found' | 'not-checked';

/** Class suffixes of the shared check rows: an absence is a note, never a failure. */
const STATUS_CLASS: Readonly<Record<RowStatus, string>> = {
  found: 'passed',
  'not-found': 'noted',
  'not-checked': 'skipped',
};

function statusLabel(status: RowStatus, t: BusinessSignalsCopy): string {
  if (status === 'found') return t.statusFound;
  return status === 'not-found' ? t.statusNotFound : t.statusNotChecked;
}

function reasonText(reason: string, t: BusinessSignalsCopy): string {
  return ownEntry(t.notCheckedReasons, reason) ?? t.notCheckedUnknown;
}

function itemLabel(key: FactKey, item: SignalItem, t: BusinessSignalsCopy): string {
  if (key === 'contactChannels') {
    const channel = ownEntry(t.channels, item.kind) ?? item.kind;
    const detail = item.detail === null ? '' : (BRAND_NAMES.get(item.detail) ?? item.detail);
    return detail === '' ? channel : `${channel} · ${detail}`;
  }
  if (key === 'hours') return ownEntry(t.hoursSources, item.kind) ?? item.kind;
  return BRAND_NAMES.get(item.kind) ?? item.kind;
}

function ItemLine(props: { label: string; item: SignalItem; t: BusinessSignalsCopy }) {
  const { item, t } = props;
  return (
    <span className="business-signals__item">
      {item.url === null ? (
        props.label
      ) : (
        <a href={item.url} target="_blank" rel="noopener noreferrer nofollow">
          {props.label}
        </a>
      )}
      {item.pageUrl === null ? null : (
        <>
          {' '}
          {t.foundOn}{' '}
          <a href={item.pageUrl} target="_blank" rel="noopener noreferrer nofollow">
            {new URL(item.pageUrl).pathname}
          </a>
        </>
      )}
    </span>
  );
}

function SignalRow(props: {
  status: RowStatus;
  title: string;
  children: ReactNode;
  t: BusinessSignalsCopy;
}) {
  return (
    <li className="module-checks__item">
      <span
        className={`module-checks__result module-checks__result--${STATUS_CLASS[props.status]}`}
      >
        {statusLabel(props.status, props.t)}
      </span>
      <span className="module-checks__title">{props.title}</span>
      <small className="module-checks__detail business-signals__detail">{props.children}</small>
    </li>
  );
}

function FactRow(props: {
  factKey: FactKey;
  fact: SignalFact;
  pagesRead: number;
  hubs: readonly SignalItem[];
  t: BusinessSignalsCopy;
}) {
  const { fact, factKey, t } = props;
  const hubs =
    factKey === 'socialProfiles' && props.hubs.length > 0 ? (
      <span className="business-signals__item">
        {t.hubNote}{' '}
        {props.hubs.map((hub, index) => (
          <span key={`${hub.url ?? ''}-${index}`}>
            {index > 0 ? ', ' : ''}
            <ItemLine label={hub.url === null ? '—' : new URL(hub.url).host} item={hub} t={t} />
          </span>
        ))}
      </span>
    ) : null;
  return (
    <SignalRow status={fact.status} title={t.titles[factKey]} t={t}>
      {fact.status === 'found'
        ? fact.items.map((item, index) => (
            <ItemLine
              key={`${item.kind}-${item.url ?? ''}-${index}`}
              label={itemLabel(factKey, item, t)}
              item={item}
              t={t}
            />
          ))
        : fact.status === 'not-found'
          ? t.notFound[factKey](props.pagesRead)
          : reasonText(fact.reason, t)}
      {hubs}
    </SignalRow>
  );
}

function blogStatus(blog: BlogSignal): RowStatus {
  if (blog.status === 'on-site' || blog.status === 'external') return 'found';
  return blog.status;
}

function BlogRow(props: {
  blog: BlogSignal;
  pagesRead: number;
  language: Language;
  t: BusinessSignalsCopy;
}) {
  const { blog, t } = props;
  const detail = (() => {
    switch (blog.status) {
      case 'on-site':
        return (
          <>
            {blog.listingUrl === null ? null : (
              <a href={blog.listingUrl} target="_blank" rel="noopener noreferrer nofollow">
                {new URL(blog.listingUrl).pathname}
              </a>
            )}{' '}
            {blog.articleCount > 0 ? <>{t.blogOnSite(blog.articleCount)} </> : null}
            {blog.newestDate === null
              ? t.blogNoDate
              : t.blogNewestDate(formatDate(`${blog.newestDate}T12:00:00Z`, props.language))}
          </>
        );
      case 'external':
        return (
          <>
            {t.blogExternal}{' '}
            {blog.url === null ? null : (
              <a href={blog.url} target="_blank" rel="noopener noreferrer nofollow">
                {blog.url}
              </a>
            )}
          </>
        );
      case 'not-found':
        return t.notFound.blog(props.pagesRead);
      default:
        return reasonText(blog.reason, t);
    }
  })();
  return (
    <SignalRow status={blogStatus(blog)} title={t.titles.blog} t={t}>
      {detail}
    </SignalRow>
  );
}

export function BusinessSignalsBlock(props: { metadata: Metadata; language: Language }) {
  const signals = businessSignalsOf(props.metadata);
  if (signals === null) return null;
  const t = businessSignalsCopy[props.language];
  return (
    <section className="business-signals" aria-labelledby="business-signals-title">
      <h4 className="module-checks__subheading" id="business-signals-title">
        {t.heading}
      </h4>
      <p className="muted">{t.lead(signals.pagesRead)}</p>
      <ul className="module-checks__list">
        {FACT_KEYS.map((key) => (
          <FactRow
            key={key}
            factKey={key}
            fact={signals.facts[key]}
            pagesRead={signals.pagesRead}
            hubs={signals.socialHubs}
            t={t}
          />
        ))}
        <BlogRow
          blog={signals.blog}
          pagesRead={signals.pagesRead}
          language={props.language}
          t={t}
        />
      </ul>
    </section>
  );
}
