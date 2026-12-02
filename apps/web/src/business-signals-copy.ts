// Copy for "What a customer can find on your site", the facts block in the SEO
// section, in the `geo-digest-copy` style: kept beside `i18n.ts` rather than in
// it, with the Russian half in `business-signals-copy.ru.ts`.
//
// One rule runs through every sentence: it reports what the pages we read
// showed. "We did not find a blog among the 12 pages we read" — never "you have
// no blog", because a page we did not read can hold one.

import { takesUkSingular, ukCountForm, type Language } from './i18n';
import { russianBusinessSignalsCopy } from './business-signals-copy.ru';

export type BusinessSignalsCopy = {
  readonly heading: string;
  readonly lead: (pagesRead: number) => string;
  readonly statusFound: string;
  readonly statusNotFound: string;
  readonly statusNotChecked: string;
  readonly titles: {
    readonly socialProfiles: string;
    readonly messengers: string;
    readonly contactChannels: string;
    readonly hours: string;
    readonly blog: string;
  };
  readonly notFound: {
    readonly socialProfiles: (pagesRead: number) => string;
    readonly messengers: (pagesRead: number) => string;
    readonly contactChannels: (pagesRead: number) => string;
    readonly hours: (pagesRead: number) => string;
    readonly blog: (pagesRead: number) => string;
  };
  /** Why an absence could not be claimed, by the reason code the scan stored. */
  readonly notCheckedReasons: Readonly<Record<string, string>>;
  readonly notCheckedUnknown: string;
  readonly foundOn: string;
  readonly channels: Readonly<Record<string, string>>;
  readonly hoursSources: Readonly<Record<string, string>>;
  readonly hubNote: string;
  readonly blogOnSite: (articles: number) => string;
  readonly blogNewestDate: (date: string) => string;
  readonly blogNoDate: string;
  readonly blogExternal: string;
};

/** "the 1 page we read", "the 12 pages we read". */
const enRead = (count: number): string => `the ${count} ${count === 1 ? 'page' : 'pages'} we read`;

const EN: BusinessSignalsCopy = {
  heading: 'What a customer can find on your site',
  lead: (pagesRead) =>
    `What ${enRead(pagesRead)} ${pagesRead === 1 ? 'shows' : 'show'} a customer: where to follow the business, how to reach it, when it is open and whether it publishes articles. These are observations, not scored checks.`,
  statusFound: 'Found',
  statusNotFound: 'Not found',
  statusNotChecked: 'Not checked',
  titles: {
    socialProfiles: 'Social network profiles',
    messengers: 'Messenger chats',
    contactChannels: 'Ways to get in touch',
    hours: 'Opening hours',
    blog: 'Blog or articles',
  },
  notFound: {
    socialProfiles: (pages) =>
      `We did not find links to the business’s own social profiles among ${enRead(pages)}.`,
    messengers: (pages) =>
      `We did not find a Telegram, Viber, WhatsApp or Messenger chat link among ${enRead(pages)}.`,
    contactChannels: (pages) =>
      `We did not find a phone number, email, contact form or chat among ${enRead(pages)}.`,
    hours: (pages) => `We did not find opening hours among ${enRead(pages)}.`,
    blog: (pages) => `We did not find a blog or article section among ${enRead(pages)}.`,
  },
  notCheckedReasons: {
    'homepage-unreadable':
      'We could not read the homepage, so we cannot say whether this is on the site.',
    'single-page':
      'This scan read only one page, which is not enough to say whether the site has this.',
    'unread-candidates': 'Some pages that may hold this were not read in this scan.',
    'not-rendered':
      'Part of this site is built by scripts this scan did not run, so it may hold this where we could not see it.',
    'hub-not-opened':
      'The site links to a link page (such as Linktree) that we did not open; the chats may be listed there.',
    'unattributed-links':
      'We found links like these, but nothing on the pages we read shows they belong to the business. Check them yourself.',
  },
  notCheckedUnknown: 'This scan could not check it.',
  foundOn: 'found on',
  channels: {
    phone: 'Phone',
    email: 'Email address',
    'contact-form': 'Contact form',
    'chat-widget': 'Chat on the site',
    messenger: 'Messenger chat',
  },
  hoursSources: {
    text: 'stated on the page',
    'structured-data': 'given in the page’s data for search engines',
  },
  hubNote: 'A link page we did not open, so we do not know which profiles it lists:',
  blogOnSite: (articles) =>
    `${articles} ${articles === 1 ? 'article' : 'articles'} found from the listing page.`,
  blogNewestDate: (date) => `The newest date we found: ${date}.`,
  blogNoDate: 'We could not read a publication date.',
  blogExternal: 'The site links to a blog hosted elsewhere:',
};

/** Genitive after «серед», with the relative pronoun agreeing: «1 сторінки, яку», «5 сторінок, які». */
const ukAmongRead = (count: number): string =>
  takesUkSingular(count)
    ? `Серед ${count} сторінки, яку ми прочитали`
    : `Серед ${count} сторінок, які ми прочитали`;

/** Locative after «на»: «на 1 сторінці, яку», «на 5 сторінках, які». */
const ukOnRead = (count: number): string =>
  takesUkSingular(count)
    ? `На ${count} сторінці, яку ми прочитали`
    : `На ${count} сторінках, які ми прочитали`;

const UK: BusinessSignalsCopy = {
  heading: 'Що клієнт знайде на вашому сайті',
  lead: (pagesRead) =>
    `${ukOnRead(pagesRead)}, клієнт бачить, де стежити за бізнесом, як з ним звʼязатися, коли він працює і чи публікує він статті. Це спостереження, а не перевірки з оцінкою.`,
  statusFound: 'Знайдено',
  statusNotFound: 'Не знайдено',
  statusNotChecked: 'Не перевірено',
  titles: {
    socialProfiles: 'Профілі в соцмережах',
    messengers: 'Чати в месенджерах',
    contactChannels: 'Способи звʼязатися',
    hours: 'Години роботи',
    blog: 'Блог або статті',
  },
  notFound: {
    socialProfiles: (pages) =>
      `${ukAmongRead(pages)}, ми не знайшли посилань на власні профілі бізнесу в соцмережах.`,
    messengers: (pages) =>
      `${ukAmongRead(pages)}, ми не знайшли посилань на чат у Telegram, Viber, WhatsApp чи Messenger.`,
    contactChannels: (pages) =>
      `${ukAmongRead(pages)}, ми не знайшли телефону, електронної пошти, форми звʼязку чи чату.`,
    hours: (pages) => `${ukAmongRead(pages)}, ми не знайшли годин роботи.`,
    blog: (pages) => `${ukAmongRead(pages)}, ми не знайшли блогу чи розділу зі статтями.`,
  },
  notCheckedReasons: {
    'homepage-unreadable':
      'Нам не вдалося прочитати головну сторінку, тож ми не можемо сказати, чи є це на сайті.',
    'single-page':
      'Ця перевірка прочитала лише одну сторінку, а цього замало, щоб сказати, чи є це на сайті.',
    'unread-candidates': 'Частину сторінок, де це може бути, у цій перевірці не прочитано.',
    'not-rendered':
      'Частину сайту будують скрипти, які ця перевірка не запускала, тож це може бути там, де ми не бачили.',
    'hub-not-opened':
      'Сайт посилається на сторінку з посиланнями (наприклад, Linktree), яку ми не відкривали; чати можуть бути вказані там.',
    'unattributed-links':
      'Ми знайшли такі посилання, але ніщо на прочитаних сторінках не показує, що вони належать бізнесу. Перевірте їх самостійно.',
  },
  notCheckedUnknown: 'Ця перевірка не змогла це перевірити.',
  foundOn: 'знайдено на',
  channels: {
    phone: 'Телефон',
    email: 'Електронна пошта',
    'contact-form': 'Форма звʼязку',
    'chat-widget': 'Чат на сайті',
    messenger: 'Чат у месенджері',
  },
  hoursSources: {
    text: 'вказано на сторінці',
    'structured-data': 'вказано в даних сторінки для пошукових систем',
  },
  hubNote: 'Сторінка з посиланнями, яку ми не відкривали, тож не знаємо, які профілі вона містить:',
  blogOnSite: (articles) =>
    `Зі сторінки зі списком знайдено ${articles} ${ukCountForm(articles, 'статтю', 'статті', 'статей')}.`,
  blogNewestDate: (date) => `Найновіша дата, яку ми знайшли: ${date}.`,
  blogNoDate: 'Нам не вдалося прочитати дату публікації.',
  blogExternal: 'Сайт посилається на блог, розміщений деінде:',
};

export const businessSignalsCopy: Readonly<Record<Language, BusinessSignalsCopy>> = {
  en: EN,
  uk: UK,
  ru: russianBusinessSignalsCopy,
};
