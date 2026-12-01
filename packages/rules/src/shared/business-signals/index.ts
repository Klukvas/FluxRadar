// businessSignalsOf: what a customer can find on the site, as a pure function of
// the crawl. Stored in the paid SEO module's metadata (Basic and Complete both
// run SEO); never a finding, never a score.

import type { CrawlResult } from '@fluxradar/crawler';

import type { SiteContext } from '../../engine/types.js';
import { blogFact } from './blog.js';
import { contactChannelItems } from './contacts.js';
import { absenceBlocker, type Vocabulary } from './gating.js';
import { hoursItems } from './hours.js';
import { isContactPath, sitePages } from './site-pages.js';
import { messengerObservation, socialObservation } from './social.js';
import type { BusinessSignals, Fact } from './types.js';

const CONTACT_TEXT = /(?<![\p{L}\d])(?:contacts?|контакти|контакты|зв'язок|связь)(?![\p{L}\d])/iu;

/** A contact page we did not read could hold any of the channels, hours or icons. */
const contactVocabulary: Vocabulary = (pathname, anchorText) =>
  isContactPath(pathname) || CONTACT_TEXT.test(anchorText.replace(/[’ʼ]/g, "'"));

const cache = new WeakMap<CrawlResult, BusinessSignals>();

/** A link page we did not open may list the chats; "no chat" beside it would claim too much. */
function unopenedHub<Item>(fact: Fact<Item>, hasHub: boolean): Fact<Item> {
  return fact.status === 'not-found' && hasHub
    ? { status: 'not-checked', reason: 'hub-not-opened' }
    : fact;
}

/** "Not found" beside a link we could not attribute would claim more than we saw. */
function unattributed<Item>(fact: Fact<Item>, doubtful: boolean): Fact<Item> {
  return fact.status === 'not-found' && doubtful
    ? { status: 'not-checked', reason: 'unattributed-links' }
    : fact;
}

export function businessSignalsOf(ctx: SiteContext): BusinessSignals {
  const cached = cache.get(ctx.crawl);
  if (cached !== undefined) return cached;
  const site = sitePages(ctx);
  const fact = <Item>(items: readonly Item[], scriptSensitive: boolean): Fact<Item> => {
    if (items.length > 0) return { status: 'found', items };
    const blocker = absenceBlocker(ctx, site, { vocabulary: contactVocabulary, scriptSensitive });
    return blocker === null ? { status: 'not-found' } : { status: 'not-checked', reason: blocker };
  };
  const social = socialObservation(site);
  const chats = messengerObservation(site, social.owned);
  const result: BusinessSignals = {
    version: 1,
    pagesRead: site.pages.length,
    socialProfiles: unattributed(fact(social.profiles, true), social.unattributedProfile),
    socialHubs: social.hubs,
    messengers: unopenedHub(
      unattributed(fact(chats.items, true), chats.doubtfulChats),
      social.hubs.length > 0,
    ),
    contactChannels: fact(contactChannelItems(site, chats.items), true),
    hours: fact(hoursItems(site), false),
    blog: blogFact(ctx, site),
  };
  cache.set(ctx.crawl, result);
  return result;
}

export type {
  BlogFact,
  BusinessSignals,
  ContactChannel,
  ContactChannelItem,
  Fact,
  HoursItem,
  MessengerItem,
  MessengerName,
  NotCheckedReason,
  SocialHubItem,
  SocialNetwork,
  SocialProfileItem,
} from './types.js';
