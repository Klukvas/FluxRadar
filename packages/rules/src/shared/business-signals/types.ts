// What a customer can find on the site: the facts block stored with the paid SEO
// module. Each fact says what the crawl showed, and says "not checked" whenever
// the crawl could not have shown an absence. An absence is a claim about pages
// we read, never about the business.

export type SocialNetwork =
  | 'instagram'
  | 'facebook'
  | 'tiktok'
  | 'youtube'
  | 'linkedin'
  | 'x'
  | 'pinterest'
  | 'threads'
  | 'telegram';

/** `instagram` is Instagram Direct (`ig.me/m/…`), a chat rather than a profile. */
export type MessengerName = 'telegram' | 'viber' | 'whatsapp' | 'messenger' | 'instagram';

export type ContactChannel = 'phone' | 'email' | 'contact-form' | 'chat-widget' | 'messenger';

/**
 * Why a fact could not be judged as absent.
 *
 * Three are about crawl coverage. `not-rendered` is about what the crawl could
 * see: it read the server's HTML, and the page showed signs that its links are
 * built by scripts that never ran.
 */
export type NotCheckedReason =
  | 'homepage-unreadable'
  | 'single-page'
  | 'unread-candidates'
  | 'not-rendered'
  /**
   * Links were found that may be the business's own — in a page body, on a
   * person's card, or two accounts on one network on the contact page — but
   * nothing read shows whose they are.
   */
  | 'unattributed-links'
  /** A link page (Linktree, msng.link) we did not open may list the chats. */
  | 'hub-not-opened';

export type Fact<Item> =
  | { readonly status: 'found'; readonly items: readonly Item[] }
  | { readonly status: 'not-found' }
  | { readonly status: 'not-checked'; readonly reason: NotCheckedReason };

export interface SocialProfileItem {
  readonly network: SocialNetwork;
  readonly url: string;
  readonly pageUrl: string;
}

export interface SocialHubItem {
  readonly url: string;
  readonly pageUrl: string;
}

export interface MessengerItem {
  readonly messenger: MessengerName;
  readonly url: string;
  readonly pageUrl: string;
}

export interface ContactChannelItem {
  readonly channel: ContactChannel;
  /** The chat provider or messenger name; absent for phone, email and form. */
  readonly detail?: string;
  readonly pageUrl: string;
}

export interface HoursItem {
  readonly source: 'text' | 'structured-data';
  readonly pageUrl: string;
}

export type BlogFact =
  | {
      readonly status: 'on-site';
      /** Null when article pages were read but their listing address is unknown. */
      readonly listingUrl: string | null;
      readonly articleCount: number;
      /** ISO date (yyyy-mm-dd) of the newest publication date found; null if none parsed. */
      readonly newestDate: string | null;
    }
  | { readonly status: 'external'; readonly url: string; readonly pageUrl: string }
  | { readonly status: 'not-found' }
  | { readonly status: 'not-checked'; readonly reason: NotCheckedReason };

export interface BusinessSignals {
  readonly version: 1;
  /** Readable in-scope pages the facts were read from. */
  readonly pagesRead: number;
  readonly socialProfiles: Fact<SocialProfileItem>;
  /** Link pages such as linktr.ee: found, but what they lead to was not opened. */
  readonly socialHubs: readonly SocialHubItem[];
  readonly messengers: Fact<MessengerItem>;
  readonly contactChannels: Fact<ContactChannelItem>;
  readonly hours: Fact<HoursItem>;
  readonly blog: BlogFact;
}

/** Caps every list so the module metadata stays small (URLs only, never HTML). */
export const MAX_ITEMS_PER_FACT = 10;

/** Longer hrefs carry tracking payloads, not an address worth storing in the metadata. */
export const MAX_STORED_URL_CHARS = 300;
