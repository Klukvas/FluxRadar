// Whether a page states opening hours. Liberal on purpose and separate from
// `hasObservedHours` (SEO-ADV-001): a Tilda table that says "Понеділок–П'ятниця"
// in one cell and "з 9 до 18" in the next states hours to a customer even though
// neither cell holds a clock time.

import type { PageSnapshot } from '@fluxradar/crawler';
import type { Node } from 'node-html-parser';
import { HTMLElement, TextNode } from 'node-html-parser';

import { visibleText } from '../../content/visible-text.js';
import { parsePage } from '../../seo/dom.js';
import { schemaNodes } from '../local-business.js';
import { beforeDate, hasHoursRange, hasSingleTime } from './clock.js';
import { MAX_BLOCK_SOURCE_CHARS } from './contacts.js';
import { CHROME_SELECTOR, type SitePages } from './site-pages.js';
import { MAX_ITEMS_PER_FACT, type HoursItem } from './types.js';

/** Cyrillic has no `\b`: a token is bounded by anything that is not a letter or digit. */
const token = (alternatives: string): string =>
  `(?<![\\p{L}\\d])(?:${alternatives})(?![\\p{L}\\d])`;
/** A stem may run on into its inflection ("понеділ" → "понеділок", "понеділка"). */
const stem = (alternatives: string): string => `(?<![\\p{L}\\d])(?:${alternatives})`;

const DAY_STEMS = [
  // Ukrainian
  'понеділ',
  'вівтор',
  "п'ятниц",
  'субот',
  'неділ',
  'графік\\s+роботи',
  'режим\\s+роботи',
  'час\\s+роботи',
  'години\\s+роботи',
  // Russian
  'понедельн',
  'вторник',
  'четверг',
  'пятниц',
  'суббот',
  'воскресен',
  'график\\s+работы',
  'режим\\s+работы',
  'время\\s+работы',
  'часы\\s+работы',
  // English
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
  'opening\\s+hours',
  'open\\s+hours',
  'business\\s+hours',
  'office\\s+hours',
  'store\\s+hours',
  'hours\\s+of\\s+operation',
  'hours\\s*:',
].join('|');
const DAY_TOKENS = [
  // Bounded rather than stems: "серед" is also "among", "четвер" opens "четвертий".
  'серед[аиу]',
  'четвер(?:га|гу)?',
  'сред[аыу]',
  'пн',
  'вт',
  'ср',
  'чт',
  'пт',
  'сб',
  'нд',
  'вс',
  'mon',
  'tues?',
  'wed',
  'thu(?:rs?)?',
  'fri',
  'sat',
  'sun',
].join('|');
/**
 * Words that also open delivery and promo copy ("Доставка щодня", "Daily
 * deals"): after these only an outright time counts, never a bare range.
 */
const LOOSE_WORDS = [
  'щодня',
  'щоденно',
  'працюємо',
  'ежедневно',
  'работаем',
  'daily',
  'every\\s+day',
  'we\\s+are\\s+open',
  "we're\\s+open",
].join('|');

/** How far after the day word its hours may follow. */
const WINDOW_CHARS = 60;
const DAY_WORD = new RegExp(`${stem(DAY_STEMS)}|${token(DAY_TOKENS)}`, 'giu');
const LOOSE_WORD = new RegExp(stem(LOOSE_WORDS), 'giu');
const ALWAYS_OPEN = new RegExp(
  `(?:24\\s*/\\s*7|${stem('цілодобово|круглосуточно|без\\s+вихідних|без\\s+выходных|open\\s+24\\s+hours')})`,
  'iu',
);

/**
 * Words that say the text is a schedule. With one of them, or in the header,
 * footer or contacts, a single time ("Пн 10:00") counts; in body copy a single
 * time after a weekday is an event ("Вебінар у четвер о 19:00").
 */
const SCHEDULE_PHRASE = new RegExp(
  stem(
    [
      'графік\\s+роботи',
      'режим\\s+роботи',
      'час\\s+роботи',
      'години\\s+роботи',
      'график\\s+работы',
      'режим\\s+работы',
      'время\\s+работы',
      'часы\\s+работы',
      'працюємо',
      'работаем',
      // Whole words: "открыто" also opens "открытость".
      'відчинено(?![\\p{L}\\d])',
      'открыто(?![\\p{L}\\d])',
      'opening\\s+hours',
      'open\\s+hours',
      'business\\s+hours',
      'office\\s+hours',
      'store\\s+hours',
      'hours\\s+of\\s+operation',
      'hours\\s*:',
      "we(?:\\s+a|')re\\s+open",
    ].join('|'),
  ),
  'iu',
);

/** A whole day word: a stem runs on through its inflection ("понеділ" → "понеділок"). */
const FULL_DAY_WORD = `(?:${stem(DAY_STEMS)}\\p{L}*|${token(DAY_TOKENS)})`;
const DAY_RANGE = `${FULL_DAY_WORD}(?:\\s*-\\s*${FULL_DAY_WORD})?`;

/**
 * A round-the-clock word states hours only right after a schedule phrase or a
 * day range ("Працюємо цілодобово", "Пн-Нд: 24/7"), or as the whole block ("Open
 * 24 hours"). Anywhere else in body copy it describes a service: "Customers book
 * 24/7", "Keep your business open 24/7", "outside business hours, 24/7".
 */
const ROUND_THE_CLOCK_AFTER_SCHEDULE = new RegExp(
  `(?:${SCHEDULE_PHRASE.source}|${DAY_RANGE})\\s*[:-]?\\s*${ALWAYS_OPEN.source}`,
  'iu',
);
const OPEN_ROUND_THE_CLOCK_BLOCK =
  /^(?:we(?: a|')re )?open 24(?: ?\/ ?7| hours)(?: a day)?(?:,? 7 days a week)?[.!]?$/iu;
/** A round-the-clock word next to these describes a service line, not opening hours. */
const SERVICE_WORD = new RegExp(
  stem(
    [
      'support|підтримк|поддержк|service|сервіс|сервис|available|доступ',
      'доставк|delivery|замовлен|заказ|order',
      'chat|чат|online|онлайн|booking|запис|бронир|бронюв',
      'hotline|call|лінія|линия|консультац',
    ].join('|'),
  ),
  'iu',
);
const SCHEDULE_WORDS = new RegExp(
  `${ALWAYS_OPEN.source}|${SCHEDULE_PHRASE.source}|${FULL_DAY_WORD}|${LOOSE_WORD.source}`,
  'giu',
);

/** Whether a text holds nothing but day, schedule and round-the-clock words. */
function holdsOnlyScheduleWords(text: string): boolean {
  return !/\p{L}/u.test(text.replace(SCHEDULE_WORDS, ' '));
}

/**
 * `surroundings` reads the text around the block, or null when that is too long
 * to judge. Only a bare word asks for it, since reading it costs a climb: "24/7"
 * alone in a <span> belongs to its sentence ("Підтримка <b><span>24/7</span></b>").
 */
function statesRoundTheClock(
  text: string,
  inChromeOrContacts: boolean,
  surroundings: () => string | null,
): boolean {
  if (!ALWAYS_OPEN.test(text) || SERVICE_WORD.test(text)) return false;
  if (ROUND_THE_CLOCK_AFTER_SCHEDULE.test(text) || OPEN_ROUND_THE_CLOCK_BLOCK.test(text)) {
    return true;
  }
  // In chrome a bare "24/7" is a schedule only when nothing else stands beside it.
  if (!inChromeOrContacts || !holdsOnlyScheduleWords(text)) return false;
  const around = surroundings();
  return around !== null && holdsOnlyScheduleWords(around);
}

/** The text after each day word, up to the window. */
function windowsAfter(text: string, pattern: RegExp): readonly string[] {
  return [...text.matchAll(pattern)].map((match) => {
    const end = (match.index ?? 0) + match[0].length;
    return text.slice(end, end + WINDOW_CHARS);
  });
}
const HOURS_BLOCKS = 'tr, li, div, p, dd, span, td';
const MAX_BLOCK_CHARS = 300;

/** NFC, one apostrophe, one dash, plain spaces: the forms editors type vary. */
export function normalizeHoursText(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[\u2019\u02bc`\u00b4]/gu, "'")
    .replace(/[\u00a0\u2007\u202f]/gu, ' ')
    .replace(/[\u2010-\u2015\u2212]/gu, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Text with a space between elements, so two table cells do not run together. */
function spacedText(node: Node): string {
  if (node instanceof TextNode) return node.text;
  if (!(node instanceof HTMLElement)) return '';
  const tag = node.tagName?.toLowerCase() ?? '';
  if (tag === 'script' || tag === 'style') return '';
  return node.childNodes.map(spacedText).join(' ');
}

/**
 * Whether a block of text states opening hours. `inChromeOrContacts` says the
 * block sits in the header, footer or on a contact page, where a weekday with a
 * single time is a schedule rather than an event, and a bare "24/7" states hours.
 * `surroundings` reads the text around the block; a lone text, as in the direct
 * tests, is its own surroundings.
 */
export function statesHours(
  text: string,
  inChromeOrContacts = false,
  surroundings: () => string | null = () => text,
): boolean {
  const normalized = normalizeHoursText(text);
  const singleTimeCounts = inChromeOrContacts || SCHEDULE_PHRASE.test(normalized);
  // A range sees the whole window, so a month right after it marks a date span;
  // a single time only counts before any year or month: after one it is a timestamp.
  const counts = (window: string, strict: boolean): boolean =>
    hasHoursRange(window, strict) || (singleTimeCounts && hasSingleTime(beforeDate(window)));
  return (
    statesRoundTheClock(normalized, inChromeOrContacts, () => {
      const around = surroundings();
      return around === null ? null : normalizeHoursText(around);
    }) ||
    windowsAfter(normalized, DAY_WORD).some((window) => counts(window, true)) ||
    windowsAfter(normalized, LOOSE_WORD).some((window) => counts(window, false))
  );
}

/** How many wrappers a bare word may sit in before its sentence is out of reach. */
const MAX_CLIMB_LEVELS = 16;

/**
 * The text of the nearest ancestor that adds something to the block's own text,
 * so wrappers ("<b><span>24/7</span></b>") do not hide the sentence. A chrome
 * element that adds nothing ends the climb: the block is all it says. Null when
 * the ancestor is too long to read as one block, or the climb runs out.
 */
function surroundingText(element: HTMLElement, ownText: string, level = 0): string | null {
  const parent = element.parentNode;
  if (level >= MAX_CLIMB_LEVELS || !(parent instanceof HTMLElement)) return null;
  if (parent.range[1] - parent.range[0] > MAX_BLOCK_SOURCE_CHARS) return null;
  const text = normalizeHoursText(spacedText(parent));
  if (text !== ownText) return text.length > MAX_BLOCK_CHARS ? null : text;
  if (parent.closest(CHROME_SELECTOR) === parent) return text;
  return surroundingText(parent, ownText, level + 1);
}

function hasStructuredHours(page: PageSnapshot): boolean {
  const root = parsePage(page);
  return (
    root.querySelector('[itemprop="openingHours"], [itemprop="openingHoursSpecification"]') !==
      null ||
    schemaNodes(page).some(
      (node) =>
        node['openingHours'] !== undefined || node['openingHoursSpecification'] !== undefined,
    )
  );
}

/** A day, schedule or round-the-clock word anywhere in a text; a cheap pre-check. */
const MENTIONS_SCHEDULE = new RegExp(
  `${DAY_WORD.source}|${LOOSE_WORD.source}|${ALWAYS_OPEN.source}`,
  'iu',
);

function mentionsSchedule(page: PageSnapshot): boolean {
  return MENTIONS_SCHEDULE.test(normalizeHoursText(visibleText(page)));
}

export function hasStatedHours(page: PageSnapshot, isContactPage = false): boolean {
  if (!mentionsSchedule(page)) return false;
  return parsePage(page)
    .querySelectorAll(HOURS_BLOCKS)
    .filter((element) => element.range[1] - element.range[0] <= MAX_BLOCK_SOURCE_CHARS)
    .some((element) => {
      const text = normalizeHoursText(spacedText(element));
      // Every stated time and "24/7" has a digit; the words without one are checked whole.
      if (text.length > MAX_BLOCK_CHARS || (!/\d/.test(text) && !ALWAYS_OPEN.test(text)))
        return false;
      if (!MENTIONS_SCHEDULE.test(text)) return false;
      return statesHours(text, isContactPage || element.closest(CHROME_SELECTOR) !== null, () =>
        surroundingText(element, text),
      );
    });
}

export function hoursItems(site: SitePages): readonly HoursItem[] {
  return site.pages
    .flatMap((page): HoursItem[] => {
      if (hasStructuredHours(page)) return [{ source: 'structured-data', pageUrl: page.finalUrl }];
      return hasStatedHours(page, site.isContactPage(page))
        ? [{ source: 'text', pageUrl: page.finalUrl }]
        : [];
    })
    .slice(0, MAX_ITEMS_PER_FACT);
}
